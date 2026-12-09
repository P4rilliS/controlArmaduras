const mongoose = require('mongoose');

/**
 * Nómina cerrada y oficial de trabajadores autorizados en planta.
 */
const NOMINA_TRABAJADORES = [
  'William',
  'Leonardo',
  'Antoni',
  'Yervin',
  'Antonio',
  'Wilkerman'
];

/**
 * Tarifas oficiales de liquidación de mano de obra ($ USD por unidad).
 */
const TARIFA_MAQUINA = 0.35;
const TARIFA_ESTABILIZADA = 0.30;

/**
 * Valores considerados como marcador de inasistencia o puesto sin asignar.
 */
const VALORES_INASISTENCIA = new Set([
  '',
  'null',
  'undefined',
  'no vino',
  'falta',
  'sin asignar',
  'ninguno',
  '[-- no vino / sin asignar --]'
]);

/**
 * Normaliza la estructura de un puesto operativo ({ trabajador, asistio, tarifa }).
 */
const normalizarObjetoPuesto = (puestoRaw, tarifaPorDefecto) => {
  if (!puestoRaw || typeof puestoRaw !== 'object') {
    const nombreLimpio = typeof puestoRaw === 'string' ? puestoRaw.trim() : '';
    const esAusente = !nombreLimpio || VALORES_INASISTENCIA.has(nombreLimpio.toLowerCase());
    return {
      trabajador: esAusente ? null : nombreLimpio,
      asistio: !esAusente,
      tarifa: tarifaPorDefecto
    };
  }

  const nombreLimpio =
    puestoRaw.trabajador !== null && puestoRaw.trabajador !== undefined
      ? String(puestoRaw.trabajador).trim()
      : '';
  const esNombreAusente = !nombreLimpio || VALORES_INASISTENCIA.has(nombreLimpio.toLowerCase());
  const trabajadorNormalizado = esNombreAusente ? null : nombreLimpio;

  const asistioNormalizado =
    trabajadorNormalizado === null
      ? false
      : puestoRaw.asistio !== undefined
      ? Boolean(puestoRaw.asistio)
      : true;

  return {
    trabajador: trabajadorNormalizado,
    asistio: asistioNormalizado,
    tarifa:
      typeof puestoRaw.tarifa === 'number' && !Number.isNaN(puestoRaw.tarifa)
        ? puestoRaw.tarifa
        : tarifaPorDefecto
  };
};

/**
 * Obtiene el conteo oficial de armaduras procesadas/estabilizadas auditado por el supervisor,
 * preservando lectura de documentos históricos que solo tenían `totalEstabilizadas`.
 */
const obtenerArmadurasProcesadasOficiales = (docTurno) => {
  if (!docTurno) return 0;
  if (docTurno.armadurasProcesadas !== undefined && docTurno.armadurasProcesadas !== null) {
    return Math.max(0, Number(docTurno.armadurasProcesadas) || 0);
  }
  return Math.max(0, Number(docTurno.totalEstabilizadas) || 0);
};

/**
 * Determina si un turno ya cuenta con cifras oficiales auditadas por el supervisor.
 */
const estaAuditadoPorSupervisor = (docTurno) => {
  if (!docTurno) return false;
  if (docTurno.auditadoPorSupervisor === true) return true;
  const cantMaquina = Math.max(0, Number(docTurno.contadorMaquina) || 0);
  const cantProcesadas = obtenerArmadurasProcesadasOficiales(docTurno);
  // Compatibilidad con registros históricos cerrados antes de incorporar la bandera
  return docTurno.auditadoPorSupervisor === undefined && (cantMaquina > 0 || cantProcesadas > 0);
};

/**
 * Calcula el desglose de liquidación de mano de obra del turno según la regla centralizada:
 * - Fuente única de verdad: `contadorMaquina` y `armadurasProcesadas` ingresados por el Supervisor.
 * - Si el turno es `esProduccionInterna` (Producción Interna / Sin Nómina): genera $0.00.
 * - Si el turno NO ha sido auditado aún (`!auditadoPorSupervisor` y ambos valores son 0): genera $0.00.
 * - Si un trabajador NO asistió a su puesto: montoPagar = $0.00 y 0 turnos computados.
 * - Puesto Máquina (si asistió): `contadorMaquina * 0.35`. Si trabajó completamente solo
 *   (sin anillador ni estabilizador) y `armadurasProcesadas > 0`, suma también `armadurasProcesadas * 0.30`.
 * - Puesto Anillador (si asistió): `armadurasProcesadas * 0.30`.
 * - Puesto Estabilizador (si asistió): `armadurasProcesadas * 0.30`.
 */
const calcularLiquidacionDesdePuestos = (docTurno) => {
  if (!docTurno || docTurno.esProduccionInterna === true) {
    return {
      tarifaMaquina: TARIFA_MAQUINA,
      tarifaEstabilizada: TARIFA_ESTABILIZADA,
      pagosPersonal: [],
      totalNominaTurno: 0
    };
  }

  const cantMaquina = Math.max(0, Number(docTurno.contadorMaquina) || 0);
  const cantProcesadas = obtenerArmadurasProcesadasOficiales(docTurno);
  const auditado = estaAuditadoPorSupervisor(docTurno);

  // Si aún no ha sido auditado por el supervisor y sus cifras están en 0, su nómina es $0.00
  if (!auditado && cantMaquina === 0 && cantProcesadas === 0) {
    return {
      tarifaMaquina: TARIFA_MAQUINA,
      tarifaEstabilizada: TARIFA_ESTABILIZADA,
      pagosPersonal: [],
      totalNominaTurno: 0
    };
  }

  const pMaquina = normalizarObjetoPuesto(
    docTurno.puestoMaquina || docTurno.encargado,
    TARIFA_MAQUINA
  );
  const opsLegados = Array.isArray(docTurno.operadores) ? docTurno.operadores : [];
  const pAnillador = normalizarObjetoPuesto(
    docTurno.puestoAnillador &&
      (docTurno.puestoAnillador.trabajador || docTurno.puestoAnillador.asistio !== undefined)
      ? docTurno.puestoAnillador
      : opsLegados[0] || null,
    TARIFA_ESTABILIZADA
  );
  const pEstabilizador = normalizarObjetoPuesto(
    docTurno.puestoEstabilizador &&
      (docTurno.puestoEstabilizador.trabajador ||
        docTurno.puestoEstabilizador.asistio !== undefined)
      ? docTurno.puestoEstabilizador
      : opsLegados[1] || null,
    TARIFA_ESTABILIZADA
  );

  const maquinaPresente = Boolean(pMaquina.asistio && pMaquina.trabajador);
  const anilladorPresente = Boolean(pAnillador.asistio && pAnillador.trabajador);
  const estabilizadorPresente = Boolean(pEstabilizador.asistio && pEstabilizador.trabajador);

  const pagoMaquinaBase = Number((cantMaquina * TARIFA_MAQUINA).toFixed(2));
  const pagoEstabilizadoBase = Number((cantProcesadas * TARIFA_ESTABILIZADA).toFixed(2));

  const pagosPersonal = [];

  // 1. Puesto Máquina (Encargado)
  if (maquinaPresente) {
    const trabajaCompletamenteSolo = !anilladorPresente && !estabilizadorPresente;
    if (trabajaCompletamenteSolo && cantProcesadas > 0) {
      const montoSolo = Number((pagoMaquinaBase + pagoEstabilizadoBase).toFixed(2));
      pagosPersonal.push({
        nombre: pMaquina.trabajador,
        puesto: 'Máquina',
        rol: 'Máquina (Encargado)',
        asistio: true,
        concepto: 'Máquina + Estabilizado',
        montoPagar: montoSolo
      });
    } else {
      pagosPersonal.push({
        nombre: pMaquina.trabajador,
        puesto: 'Máquina',
        rol: 'Máquina (Encargado)',
        asistio: true,
        concepto: 'Máquina',
        montoPagar: pagoMaquinaBase
      });
    }
  } else if (pMaquina.trabajador) {
    pagosPersonal.push({
      nombre: pMaquina.trabajador,
      puesto: 'Máquina',
      rol: 'Máquina (Encargado)',
      asistio: false,
      concepto: 'Inasistencia / Falta ($0.00)',
      montoPagar: 0
    });
  }

  // 2. Puesto Anillador
  if (anilladorPresente) {
    pagosPersonal.push({
      nombre: pAnillador.trabajador,
      puesto: 'Anillador',
      rol: 'Anillador',
      asistio: true,
      concepto: 'Estabilizado',
      montoPagar: pagoEstabilizadoBase
    });
  } else if (pAnillador.trabajador) {
    pagosPersonal.push({
      nombre: pAnillador.trabajador,
      puesto: 'Anillador',
      rol: 'Anillador',
      asistio: false,
      concepto: 'Inasistencia / Falta ($0.00)',
      montoPagar: 0
    });
  }

  // 3. Puesto Estabilizador
  if (estabilizadorPresente) {
    pagosPersonal.push({
      nombre: pEstabilizador.trabajador,
      puesto: 'Estabilizador',
      rol: 'Estabilizador',
      asistio: true,
      concepto: 'Estabilizado',
      montoPagar: pagoEstabilizadoBase
    });
  } else if (pEstabilizador.trabajador) {
    pagosPersonal.push({
      nombre: pEstabilizador.trabajador,
      puesto: 'Estabilizador',
      rol: 'Estabilizador',
      asistio: false,
      concepto: 'Inasistencia / Falta ($0.00)',
      montoPagar: 0
    });
  }

  const totalNominaTurno = Number(
    pagosPersonal
      .filter((p) => p.asistio !== false)
      .reduce((acc, p) => acc + (Number(p.montoPagar) || 0), 0)
      .toFixed(2)
  );

  return {
    tarifaMaquina: TARIFA_MAQUINA,
    tarifaEstabilizada: TARIFA_ESTABILIZADA,
    pagosPersonal,
    totalNominaTurno
  };
};

/**
 * Subesquema para cada puesto de la línea operativa (Máquina, Anillador, Estabilizador).
 */
const crearEsquemaPuesto = (tarifaPorDefecto) =>
  new mongoose.Schema(
    {
      trabajador: {
        type: String,
        default: null,
        trim: true,
        validate: {
          validator: function (valor) {
            if (valor === null || valor === undefined || valor === '') return true;
            return NOMINA_TRABAJADORES.includes(valor);
          },
          message:
            'El trabajador asignado al puesto debe pertenecer a la nómina autorizada (William, Leonardo, Antoni, Yervin, Antonio, Wilkerman)'
        }
      },
      asistio: {
        type: Boolean,
        default: false
      },
      tarifa: {
        type: Number,
        default: tarifaPorDefecto,
        min: 0
      }
    },
    { _id: false }
  );

/**
 * Esquema principal de Turno para el control de producción y nómina centralizada.
 * - En planta los operadores únicamente abren (registrando asistencia en los 3 puestos) y cierran el turno.
 * - El Supervisor carga los conteos oficiales (`contadorMaquina` y `armadurasProcesadas`),
 *   que constituyen la fuente única de verdad para el cálculo de diferencias y nómina.
 */
const TurnoEsquema = new mongoose.Schema(
  {
    fecha: {
      type: Date,
      required: [true, 'La fecha del turno es obligatoria'],
      default: Date.now
    },
    fechaApertura: {
      type: Date,
      default: Date.now
    },
    horaApertura: {
      type: String,
      default: '',
      trim: true
    },
    fechaCierre: {
      type: Date,
      default: null
    },
    horaCierre: {
      type: String,
      default: '',
      trim: true
    },
    tipoTurno: {
      type: String,
      required: [true, 'El selector de turno es obligatorio'],
      enum: {
        values: ['Primer Turno', 'Segundo Turno'],
        message: 'El tipo de turno debe ser "Primer Turno" o "Segundo Turno"'
      }
    },
    // Asignación explícita de los 3 puestos esenciales de la línea operativa
    puestoMaquina: {
      type: crearEsquemaPuesto(TARIFA_MAQUINA),
      default: () => ({ trabajador: null, asistio: false, tarifa: TARIFA_MAQUINA })
    },
    puestoAnillador: {
      type: crearEsquemaPuesto(TARIFA_ESTABILIZADA),
      default: () => ({ trabajador: null, asistio: false, tarifa: TARIFA_ESTABILIZADA })
    },
    puestoEstabilizador: {
      type: crearEsquemaPuesto(TARIFA_ESTABILIZADA),
      default: () => ({ trabajador: null, asistio: false, tarifa: TARIFA_ESTABILIZADA })
    },
    // Campos legados sincronizados para compatibilidad hacia atrás
    encargado: {
      type: String,
      default: null,
      trim: true,
      validate: {
        validator: function (valor) {
          if (valor === null || valor === undefined || valor === '') return true;
          return NOMINA_TRABAJADORES.includes(valor);
        },
        message:
          'El encargado debe ser un trabajador válido de la nómina (William, Antoni, Yervin, Antonio, Wilkerman, Leonardo)'
      }
    },
    operadores: {
      type: [
        {
          type: String,
          trim: true,
          enum: {
            values: NOMINA_TRABAJADORES,
            message:
              'Cada acompañante debe pertenecer a la nómina autorizada (William, Antoni, Yervin, Antonio, Wilkerman, Leonardo)'
          }
        }
      ],
      default: [],
      validate: [
        {
          validator: function (listaOperadores) {
            if (!Array.isArray(listaOperadores)) return false;
            return listaOperadores.length <= 2;
          },
          message: 'Solo se permiten hasta un máximo de 2 acompañantes por turno'
        }
      ]
    },
    // =========================================================================
    // CONTEO OFICIAL AUDITADO POR EL SUPERVISOR (FUENTE ÚNICA DE VERDAD)
    // =========================================================================
    recibidasSinAnillar: {
      type: Number,
      default: 0,
      min: [0, 'Las armaduras recibidas sin anillar no pueden ser negativas']
    },
    dejadasSinAnillar: {
      type: Number,
      default: 0,
      min: [0, 'Las armaduras dejadas sin anillar no pueden ser negativas']
    },
    contadorMaquina: {
      type: Number,
      default: 0,
      min: [0, 'El contador de máquina no puede ser un valor negativo']
    },
    armadurasProcesadas: {
      type: Number,
      default: 0,
      min: [0, 'Las armaduras procesadas no pueden ser un valor negativo']
    },
    // Sincronizado con armadurasProcesadas para compatibilidad con reportes previos
    totalEstabilizadas: {
      type: Number,
      default: 0,
      min: 0
    },
    diferencia: {
      type: Number,
      default: 0
    },
    auditadoPorSupervisor: {
      type: Boolean,
      default: false
    },
    observacionesSupervisor: {
      type: String,
      default: '',
      trim: true,
      maxlength: [500, 'Las observaciones del supervisor no pueden exceder los 500 caracteres']
    },
    fechaAuditoriaSupervisor: {
      type: Date,
      default: null
    },
    estado: {
      type: String,
      enum: {
        values: ['En Progreso', 'Cerrado'],
        message: 'El estado del turno debe ser "En Progreso" o "Cerrado"'
      },
      default: 'En Progreso'
    },
    tokenDispositivo: {
      type: String,
      default: '',
      trim: true
    },
    // Bandera para turnos operados directamente por el Supervisor ("Producción Interna / Sin Nómina")
    esProduccionInterna: {
      type: Boolean,
      default: false
    },
    // Control flexible de Armaduras Sin Anillar (sin bloqueos en cascada)
    controlSinAnillar: {
      recibidasSinAnillar: { type: Number, default: 0 },
      producidasMaquina: { type: Number, default: 0 },
      dejadasSinAnillar: { type: Number, default: 0 },
      anilladasReales: { type: Number, default: 0 },
      observacion: { type: String, default: '', trim: true },
      registrado: { type: Boolean, default: false },
      actualizadoEn: { type: Date, default: null }
    },
    liquidacion: {
      tarifaMaquina: { type: Number, default: TARIFA_MAQUINA },
      tarifaEstabilizada: { type: Number, default: TARIFA_ESTABILIZADA },
      pagosPersonal: [
        {
          nombre: { type: String, trim: true },
          puesto: { type: String, trim: true }, // 'Máquina', 'Anillador', 'Estabilizador'
          rol: { type: String, trim: true },
          asistio: { type: Boolean, default: true },
          concepto: { type: String, trim: true }, // 'Máquina + Estabilizado', 'Máquina', 'Estabilizado', 'Inasistencia / Falta ($0.00)'
          montoPagar: { type: Number, default: 0 }
        }
      ],
      totalNominaTurno: { type: Number, default: 0 }
    }
  },
  {
    timestamps: true
  }
);

/**
 * Middleware pre-validación:
 * 1. Sincroniza bidireccionalmente los 3 puestos (`puestoMaquina`, `puestoAnillador`, `puestoEstabilizador`)
 *    con los campos legados (`encargado`, `operadores`).
 * 2. Verifica que exista AL MENOS UN trabajador presente (`asistio: true`), salvo cuando el turno
 *    se marca como `esProduccionInterna: true` (Producción Interna / Sin Nómina del Supervisor).
 * 3. Verifica unicidad (una misma persona presente no puede ocupar dos puestos simultáneamente).
 */
TurnoEsquema.pre('validate', function (next) {
  const tienePuestosExplicitos =
    (this.puestoMaquina &&
      (this.puestoMaquina.trabajador !== null || this.puestoMaquina.asistio === true)) ||
    (this.puestoAnillador &&
      (this.puestoAnillador.trabajador !== null || this.puestoAnillador.asistio === true)) ||
    (this.puestoEstabilizador &&
      (this.puestoEstabilizador.trabajador !== null || this.puestoEstabilizador.asistio === true));

  const opsLegados = Array.isArray(this.operadores) ? this.operadores.filter(Boolean) : [];

  if (!tienePuestosExplicitos && (this.encargado || opsLegados.length > 0)) {
    this.puestoMaquina = normalizarObjetoPuesto(this.encargado, TARIFA_MAQUINA);
    this.puestoAnillador = normalizarObjetoPuesto(opsLegados[0] || null, TARIFA_ESTABILIZADA);
    this.puestoEstabilizador = normalizarObjetoPuesto(opsLegados[1] || null, TARIFA_ESTABILIZADA);
  } else {
    this.puestoMaquina = normalizarObjetoPuesto(this.puestoMaquina, TARIFA_MAQUINA);
    this.puestoAnillador = normalizarObjetoPuesto(this.puestoAnillador, TARIFA_ESTABILIZADA);
    this.puestoEstabilizador = normalizarObjetoPuesto(
      this.puestoEstabilizador,
      TARIFA_ESTABILIZADA
    );
  }

  // Sincronizar campos legados para compatibilidad hacia atrás
  this.encargado =
    this.puestoMaquina.asistio && this.puestoMaquina.trabajador
      ? this.puestoMaquina.trabajador
      : null;

  const acompanantesPresentes = [];
  if (this.puestoAnillador.asistio && this.puestoAnillador.trabajador) {
    acompanantesPresentes.push(this.puestoAnillador.trabajador);
  }
  if (this.puestoEstabilizador.asistio && this.puestoEstabilizador.trabajador) {
    acompanantesPresentes.push(this.puestoEstabilizador.trabajador);
  }
  this.operadores = acompanantesPresentes;

  const listaPuestos = [
    { clave: 'puestoMaquina', etiqueta: 'Máquina (Encargado)', datos: this.puestoMaquina },
    { clave: 'puestoAnillador', etiqueta: 'Anillador', datos: this.puestoAnillador },
    { clave: 'puestoEstabilizador', etiqueta: 'Estabilizador', datos: this.puestoEstabilizador }
  ];

  for (const item of listaPuestos) {
    if (item.datos.asistio && !item.datos.trabajador) {
      this.invalidate(
        item.clave,
        `El puesto de ${item.etiqueta} tiene asistencia marcada pero no tiene trabajador asignado.`
      );
    }
  }

  const trabajadoresPresentes = listaPuestos
    .filter((item) => item.datos.asistio && item.datos.trabajador)
    .map((item) => item.datos.trabajador);

  if (trabajadoresPresentes.length === 0 && !this.esProduccionInterna) {
    this.invalidate(
      'puestoMaquina',
      'Debe haber al menos un trabajador presente con asistencia confirmada para abrir el turno, o marcar "Producción Interna / Sin Nómina (Supervisor)".'
    );
  }

  if (new Set(trabajadoresPresentes).size !== trabajadoresPresentes.length) {
    this.invalidate(
      'puestoMaquina',
      'Una misma persona presente no puede ocupar dos puestos distintos simultáneamente en el mismo turno.'
    );
  }

  next();
});

/**
 * Middleware pre-guardado (`pre('save')`):
 * 1. Toma como fuente única de verdad `contadorMaquina` y `armadurasProcesadas` auditados por el supervisor.
 * 2. Mantiene `totalEstabilizadas` sincronizado con `armadurasProcesadas`.
 * 3. Recalcula `diferencia = contadorMaquina - armadurasProcesadas` cuando el turno fue auditado.
 * 4. Recalcula `liquidacion` exclusivamente a partir de las cifras auditadas y la asistencia confirmada.
 */
TurnoEsquema.pre('save', function (next) {
  const cantRecibidas = Math.max(
    0,
    Math.round(
      this.recibidasSinAnillar !== undefined && this.recibidasSinAnillar !== null
        ? Number(this.recibidasSinAnillar) || 0
        : Number(this.controlSinAnillar?.recibidasSinAnillar) || 0
    )
  );
  const cantDejadas = Math.max(
    0,
    Math.round(
      this.dejadasSinAnillar !== undefined && this.dejadasSinAnillar !== null
        ? Number(this.dejadasSinAnillar) || 0
        : Number(this.controlSinAnillar?.dejadasSinAnillar) || 0
    )
  );
  const cantMaquina = Math.max(0, Math.round(Number(this.contadorMaquina) || 0));
  const cantProcesadas = Math.max(
    0,
    Math.round(
      this.armadurasProcesadas !== undefined && this.armadurasProcesadas !== null
        ? Number(this.armadurasProcesadas) || 0
        : Number(this.totalEstabilizadas) || 0
    )
  );

  this.recibidasSinAnillar = cantRecibidas;
  this.dejadasSinAnillar = cantDejadas;
  this.contadorMaquina = cantMaquina;
  this.armadurasProcesadas = cantProcesadas;
  this.totalEstabilizadas = cantProcesadas;

  if (this.auditadoPorSupervisor || cantMaquina > 0 || cantProcesadas > 0) {
    this.diferencia = cantMaquina - cantProcesadas;
  } else {
    this.diferencia = 0;
  }

  if (this.auditadoPorSupervisor || (this.controlSinAnillar && this.controlSinAnillar.registrado)) {
    this.controlSinAnillar = {
      recibidasSinAnillar: cantRecibidas,
      producidasMaquina: cantMaquina,
      dejadasSinAnillar: cantDejadas,
      anilladasReales: cantProcesadas,
      observacion:
        this.observacionesSupervisor ||
        (this.controlSinAnillar && this.controlSinAnillar.observacion) ||
        '',
      registrado: true,
      actualizadoEn:
        this.fechaAuditoriaSupervisor ||
        (this.controlSinAnillar && this.controlSinAnillar.actualizadoEn) ||
        new Date()
    };
  }

  this.liquidacion = calcularLiquidacionDesdePuestos(this);

  next();
});

const ModeloTurno = mongoose.model('Turno', TurnoEsquema, 'armaduras');
ModeloTurno.NOMINA_TRABAJADORES = NOMINA_TRABAJADORES;
ModeloTurno.TARIFA_MAQUINA = TARIFA_MAQUINA;
ModeloTurno.TARIFA_ESTABILIZADA = TARIFA_ESTABILIZADA;
ModeloTurno.normalizarObjetoPuesto = normalizarObjetoPuesto;
ModeloTurno.obtenerArmadurasProcesadasOficiales = obtenerArmadurasProcesadasOficiales;
ModeloTurno.estaAuditadoPorSupervisor = estaAuditadoPorSupervisor;
ModeloTurno.calcularLiquidacionDesdePuestos = calcularLiquidacionDesdePuestos;

module.exports = ModeloTurno;
