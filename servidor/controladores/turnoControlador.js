const crypto = require('crypto');
const mongoose = require('mongoose');
const Turno = require('../modelos/Turno');

/**
 * Genera un identificador único de dispositivo para la sesión del turno activo.
 */
const generarTokenDispositivoServidor = () => {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `disp-${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
};

const NOMINA_TRABAJADORES = Turno.NOMINA_TRABAJADORES || [
  'William',
  'Leonardo',
  'Antoni',
  'Yervin',
  'Antonio',
  'Wilkerman'
];

// Tarifas oficiales de pago por producción en planta (USD)
const TARIFA_MAQUINA = Turno.TARIFA_MAQUINA || 0.35;
const TARIFA_ESTABILIZADA = Turno.TARIFA_ESTABILIZADA || 0.30;

/**
 * Obtiene una descripción legible de los trabajadores presentes en el turno.
 */
const obtenerDescripcionEquipoTurno = (turno) => {
  if (!turno) return 'Equipo en planta';
  const presentes = [];
  if (turno.puestoMaquina?.asistio && turno.puestoMaquina?.trabajador) {
    presentes.push(`${turno.puestoMaquina.trabajador} (Máquina)`);
  } else if (turno.encargado) {
    presentes.push(`${turno.encargado} (Máquina)`);
  }

  if (turno.puestoAnillador?.asistio && turno.puestoAnillador?.trabajador) {
    presentes.push(`${turno.puestoAnillador.trabajador} (Anillador)`);
  }
  if (turno.puestoEstabilizador?.asistio && turno.puestoEstabilizador?.trabajador) {
    presentes.push(`${turno.puestoEstabilizador.trabajador} (Estabilizador)`);
  }

  if (presentes.length === 0 && Array.isArray(turno.operadores)) {
    turno.operadores.filter(Boolean).forEach((op) => presentes.push(op));
  }

  if (turno.esProduccionInterna) {
    return presentes.length > 0
      ? `${presentes.join(', ')} · Producción Interna / Sin Nómina`
      : 'Producción Interna / Supervisor (Sin Nómina)';
  }

  return presentes.length > 0 ? presentes.join(', ') : 'Equipo de planta';
};

/**
 * Verifica que el dispositivo que intenta modificar o cerrar el turno
 * posea el tokenDispositivo activo registrado en la base de datos.
 */
const verificarControlDispositivo = (turno, req) => {
  if (!turno.tokenDispositivo) {
    return { autorizado: true };
  }

  const tokenEnviado =
    req.headers['x-token-dispositivo'] ||
    (req.body && req.body.tokenDispositivo) ||
    (req.query && req.query.tokenDispositivo) ||
    '';

  if (String(turno.tokenDispositivo).trim() !== String(tokenEnviado).trim()) {
    const responsable = obtenerDescripcionEquipoTurno(turno);
    return {
      autorizado: false,
      mensaje: `Modo Consulta: Turno activo a cargo de ${responsable}. Los controles de gestión están bloqueados en este dispositivo.`
    };
  }

  return { autorizado: true };
};

/**
 * Calcula la liquidación oficial del turno delegando en la regla centralizada del modelo.
 */
const calcularLiquidacionTurno = (datosTurno) => {
  return Turno.calcularLiquidacionDesdePuestos(datosTurno);
};

/**
 * Genera la hora actual formateada en formato legible de 12 horas (ej. "07:05 a. m.").
 */
const formatearHoraServidor = (fecha = new Date()) => {
  return fecha.toLocaleTimeString('es-VE', {
    timeZone: 'America/Caracas',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
};

/**
 * Normaliza y valida los 3 puestos operativos (`puestoMaquina`, `puestoAnillador`, `puestoEstabilizador`)
 * manteniendo compatibilidad total con llamadas que envíen `encargado` y `operadores`.
 */
const normalizarYValidarPersonal = (entradaPrincipal, operadoresLegados) => {
  let payload = {};
  if (
    entradaPrincipal &&
    typeof entradaPrincipal === 'object' &&
    !Array.isArray(entradaPrincipal)
  ) {
    payload = entradaPrincipal;
  } else {
    payload = {
      encargado: entradaPrincipal,
      operadores: operadoresLegados
    };
  }

  const tienePuestosExplicitos =
    payload.puestoMaquina !== undefined ||
    payload.puestoAnillador !== undefined ||
    payload.puestoEstabilizador !== undefined;

  const listaOps = Array.isArray(payload.operadores)
    ? payload.operadores.map((op) => (op ? String(op).trim() : '')).filter(Boolean)
    : [];

  const puestoMaquina = Turno.normalizarObjetoPuesto(
    tienePuestosExplicitos ? payload.puestoMaquina : payload.encargado,
    TARIFA_MAQUINA
  );
  const puestoAnillador = Turno.normalizarObjetoPuesto(
    tienePuestosExplicitos ? payload.puestoAnillador : listaOps[0] || null,
    TARIFA_ESTABILIZADA
  );
  const puestoEstabilizador = Turno.normalizarObjetoPuesto(
    tienePuestosExplicitos ? payload.puestoEstabilizador : listaOps[1] || null,
    TARIFA_ESTABILIZADA
  );

  const definicionPuestos = [
    { etiqueta: 'Máquina (Encargado)', datos: puestoMaquina },
    { etiqueta: 'Anillador', datos: puestoAnillador },
    { etiqueta: 'Estabilizador', datos: puestoEstabilizador }
  ];

  for (const item of definicionPuestos) {
    if (item.datos.trabajador && !NOMINA_TRABAJADORES.includes(item.datos.trabajador)) {
      return {
        valido: false,
        mensaje: `El trabajador "${item.datos.trabajador}" en el puesto de ${item.etiqueta} no pertenece a la nómina autorizada (${NOMINA_TRABAJADORES.join(', ')}).`
      };
    }
    if (item.datos.asistio && !item.datos.trabajador) {
      return {
        valido: false,
        mensaje: `El puesto de ${item.etiqueta} marca asistencia pero no tiene un trabajador asignado.`
      };
    }
  }

  const presentes = definicionPuestos
    .filter((item) => item.datos.asistio && item.datos.trabajador)
    .map((item) => item.datos.trabajador);

  const esProduccionInterna = Boolean(payload.esProduccionInterna);

  if (presentes.length === 0 && !esProduccionInterna) {
    return {
      valido: false,
      mensaje:
        'Debe seleccionar al menos un trabajador presente en alguno de los 3 puestos (Máquina, Anillador o Estabilizador) o marcar "Producción Interna / Sin Nómina (Supervisor)" para abrir el turno.'
    };
  }

  if (new Set(presentes).size !== presentes.length) {
    return {
      valido: false,
      mensaje:
        'Una misma persona no puede ocupar más de un puesto simultáneamente en el mismo turno.'
    };
  }

  const encargadoSincronizado =
    puestoMaquina.asistio && puestoMaquina.trabajador ? puestoMaquina.trabajador : null;
  const operadoresSincronizados = [
    puestoAnillador.asistio && puestoAnillador.trabajador ? puestoAnillador.trabajador : null,
    puestoEstabilizador.asistio && puestoEstabilizador.trabajador
      ? puestoEstabilizador.trabajador
      : null
  ].filter(Boolean);

  return {
    valido: true,
    esProduccionInterna,
    puestoMaquina,
    puestoAnillador,
    puestoEstabilizador,
    encargado: encargadoSincronizado,
    operadores: operadoresSincronizados
  };
};

/**
 * Parsea una cadena de fecha YYYY-MM-DD al mediodía local para evitar cambios de día por zona horaria.
 */
const parsearFechaSegura = (fecha) => {
  if (!fecha) return new Date();
  if (typeof fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fecha.trim())) {
    return new Date(`${fecha.trim()}T12:00:00`);
  }
  const fechaParseada = new Date(fecha);
  return Number.isNaN(fechaParseada.getTime()) ? new Date() : fechaParseada;
};

/**
 * Normaliza los 3 puestos y los campos de conteo oficial en un objeto de turno
 * (garantizando compatibilidad con registros históricos en MongoDB).
 */
const normalizarObjetoTurnoRespuesta = (objetoTurno) => {
  if (!objetoTurno) return objetoTurno;
  const opsLegados = Array.isArray(objetoTurno.operadores) ? objetoTurno.operadores : [];

  const tienePuestos =
    (objetoTurno.puestoMaquina &&
      (objetoTurno.puestoMaquina.trabajador || objetoTurno.puestoMaquina.asistio)) ||
    (objetoTurno.puestoAnillador &&
      (objetoTurno.puestoAnillador.trabajador || objetoTurno.puestoAnillador.asistio)) ||
    (objetoTurno.puestoEstabilizador &&
      (objetoTurno.puestoEstabilizador.trabajador || objetoTurno.puestoEstabilizador.asistio));

  if (!tienePuestos && (objetoTurno.encargado || opsLegados.length > 0)) {
    objetoTurno.puestoMaquina = Turno.normalizarObjetoPuesto(
      objetoTurno.encargado,
      TARIFA_MAQUINA
    );
    objetoTurno.puestoAnillador = Turno.normalizarObjetoPuesto(
      opsLegados[0] || null,
      TARIFA_ESTABILIZADA
    );
    objetoTurno.puestoEstabilizador = Turno.normalizarObjetoPuesto(
      opsLegados[1] || null,
      TARIFA_ESTABILIZADA
    );
  } else {
    objetoTurno.puestoMaquina = Turno.normalizarObjetoPuesto(
      objetoTurno.puestoMaquina,
      TARIFA_MAQUINA
    );
    objetoTurno.puestoAnillador = Turno.normalizarObjetoPuesto(
      objetoTurno.puestoAnillador,
      TARIFA_ESTABILIZADA
    );
    objetoTurno.puestoEstabilizador = Turno.normalizarObjetoPuesto(
      objetoTurno.puestoEstabilizador,
      TARIFA_ESTABILIZADA
    );
  }

  const cantProcesadas = Turno.obtenerArmadurasProcesadasOficiales(objetoTurno);
  const cantMaquina = Math.max(0, Number(objetoTurno.contadorMaquina) || 0);
  const cantRecibidas = Math.max(
    0,
    Number(
      objetoTurno.recibidasSinAnillar !== undefined && objetoTurno.recibidasSinAnillar !== null
        ? objetoTurno.recibidasSinAnillar
        : objetoTurno.controlSinAnillar?.recibidasSinAnillar
    ) || 0
  );
  const cantDejadas = Math.max(
    0,
    Number(
      objetoTurno.dejadasSinAnillar !== undefined && objetoTurno.dejadasSinAnillar !== null
        ? objetoTurno.dejadasSinAnillar
        : objetoTurno.controlSinAnillar?.dejadasSinAnillar
    ) || 0
  );
  const auditado = Turno.estaAuditadoPorSupervisor(objetoTurno);

  objetoTurno.recibidasSinAnillar = cantRecibidas;
  objetoTurno.dejadasSinAnillar = cantDejadas;
  objetoTurno.contadorMaquina = cantMaquina;
  objetoTurno.armadurasProcesadas = cantProcesadas;
  objetoTurno.totalEstabilizadas = cantProcesadas;
  objetoTurno.auditadoPorSupervisor = auditado;
  objetoTurno.diferencia = auditado ? cantMaquina - cantProcesadas : 0;

  return objetoTurno;
};

/**
 * Oculta estrictamente el objeto de liquidación financiera en todas las respuestas
 * públicas dirigidas a los operadores de planta por confidencialidad.
 */
const ocultarLiquidacionParaOperador = (docTurno) => {
  if (!docTurno) return null;
  const objeto = docTurno.toObject ? docTurno.toObject() : { ...docTurno };
  delete objeto.liquidacion;
  return normalizarObjetoTurnoRespuesta(objeto);
};

/**
 * Obtiene el turno actualmente "En Progreso" (si existe) para restaurar
 * la sesión de trabajo en la tablet o teléfono de planta (sin exponer liquidacion).
 * GET /api/turnos/activo
 */
const obtenerTurnoActivo = async (req, res) => {
  try {
    const turnoActivo = await Turno.findOne({ estado: 'En Progreso' })
      .select('-liquidacion')
      .sort({ createdAt: -1 });

    return res.status(200).json({
      exito: true,
      turno: turnoActivo ? ocultarLiquidacionParaOperador(turnoActivo) : null
    });
  } catch (error) {
    console.error('[Controlador Turno] Error al obtener turno activo:', error);
    return res.status(500).json({
      exito: false,
      mensaje: 'Error interno al consultar el turno activo en el servidor.',
      error: error.message
    });
  }
};

/**
 * Inicia un nuevo turno en estado "En Progreso" aplicando bloqueo estricto de turno único
 * y registrando automáticamente la fecha, hora exacta de apertura y asistencia de los 3 puestos.
 * POST /api/turnos
 */
const iniciarTurno = async (req, res) => {
  try {
    const {
      tipoTurno,
      puestoMaquina,
      puestoAnillador,
      puestoEstabilizador,
      encargado,
      operadores,
      esProduccionInterna,
      tokenDispositivo
    } = req.body;

    // 1. Regla de Turno Único Activo (Bloqueo Estricto con HTTP 400)
    const turnoAbiertoExistente = await Turno.findOne({ estado: 'En Progreso' }).sort({
      createdAt: -1
    });
    if (turnoAbiertoExistente) {
      return res.status(400).json({
        exito: false,
        mensaje:
          'No se puede iniciar un nuevo turno: ya existe un turno activo en planta. Debe ser cerrado primero.',
        turno: ocultarLiquidacionParaOperador(turnoAbiertoExistente)
      });
    }

    if (!tipoTurno || !['Primer Turno', 'Segundo Turno'].includes(tipoTurno)) {
      return res.status(400).json({
        exito: false,
        mensaje: 'Debe seleccionar obligatoriamente "Primer Turno" o "Segundo Turno".'
      });
    }

    const validacionPersonal = normalizarYValidarPersonal({
      puestoMaquina,
      puestoAnillador,
      puestoEstabilizador,
      encargado,
      operadores,
      esProduccionInterna
    });
    if (!validacionPersonal.valido) {
      return res.status(400).json({
        exito: false,
        mensaje: validacionPersonal.mensaje
      });
    }

    // 2. Registro automático de fecha, hora exacta de apertura y token maestro del dispositivo
    const ahora = new Date();
    const horaApertura = formatearHoraServidor(ahora);
    const tokenMaestro =
      tokenDispositivo && String(tokenDispositivo).trim()
        ? String(tokenDispositivo).trim()
        : generarTokenDispositivoServidor();

    const nuevoTurno = new Turno({
      fecha: ahora,
      fechaApertura: ahora,
      horaApertura,
      fechaCierre: null,
      horaCierre: '',
      tipoTurno,
      esProduccionInterna: validacionPersonal.esProduccionInterna,
      puestoMaquina: validacionPersonal.puestoMaquina,
      puestoAnillador: validacionPersonal.puestoAnillador,
      puestoEstabilizador: validacionPersonal.puestoEstabilizador,
      encargado: validacionPersonal.encargado,
      operadores: validacionPersonal.operadores,
      contadorMaquina: 0,
      armadurasProcesadas: 0,
      totalEstabilizadas: 0,
      diferencia: 0,
      auditadoPorSupervisor: false,
      estado: 'En Progreso',
      tokenDispositivo: tokenMaestro
    });

    await nuevoTurno.save();

    const responsableEquipo = obtenerDescripcionEquipoTurno(nuevoTurno);

    return res.status(201).json({
      exito: true,
      mensaje: `${tipoTurno} iniciado a las ${horaApertura} (${responsableEquipo}).`,
      turno: ocultarLiquidacionParaOperador(nuevoTurno)
    });
  } catch (error) {
    console.error('[Controlador Turno] Error al iniciar turno:', error);
    return res.status(400).json({
      exito: false,
      mensaje: error.message || 'No se pudo iniciar el turno.',
      error: error.message
    });
  }
};

/**
 * Actualiza los metadatos del personal o tipo de turno
 * únicamente si el turno aún se encuentra "En Progreso".
 * PUT /api/turnos/:id/datos
 */
const actualizarDatosTurno = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      tipoTurno,
      puestoMaquina,
      puestoAnillador,
      puestoEstabilizador,
      encargado,
      operadores,
      esProduccionInterna
    } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        exito: false,
        mensaje: 'El identificador del turno no es válido.'
      });
    }

    const turno = await Turno.findById(id);
    if (!turno) {
      return res.status(404).json({
        exito: false,
        mensaje: 'No se encontró el turno especificado.'
      });
    }

    if (turno.estado === 'Cerrado') {
      return res.status(403).json({
        exito: false,
        mensaje: 'Este turno ya fue cerrado y su edición está bloqueada.'
      });
    }

    const permiso = verificarControlDispositivo(turno, req);
    if (!permiso.autorizado) {
      return res.status(403).json({
        exito: false,
        mensaje: permiso.mensaje
      });
    }

    if (tipoTurno) {
      if (!['Primer Turno', 'Segundo Turno'].includes(tipoTurno)) {
        return res.status(400).json({
          exito: false,
          mensaje: 'El tipo de turno debe ser "Primer Turno" o "Segundo Turno".'
        });
      }
      turno.tipoTurno = tipoTurno;
    }

    const validacionPersonal = normalizarYValidarPersonal({
      puestoMaquina: puestoMaquina !== undefined ? puestoMaquina : turno.puestoMaquina,
      puestoAnillador: puestoAnillador !== undefined ? puestoAnillador : turno.puestoAnillador,
      puestoEstabilizador:
        puestoEstabilizador !== undefined ? puestoEstabilizador : turno.puestoEstabilizador,
      encargado: encargado !== undefined ? encargado : turno.encargado,
      operadores: operadores !== undefined ? operadores : turno.operadores,
      esProduccionInterna:
        esProduccionInterna !== undefined ? esProduccionInterna : turno.esProduccionInterna
    });
    if (!validacionPersonal.valido) {
      return res.status(400).json({
        exito: false,
        mensaje: validacionPersonal.mensaje
      });
    }

    turno.esProduccionInterna = validacionPersonal.esProduccionInterna;
    turno.puestoMaquina = validacionPersonal.puestoMaquina;
    turno.puestoAnillador = validacionPersonal.puestoAnillador;
    turno.puestoEstabilizador = validacionPersonal.puestoEstabilizador;
    turno.encargado = validacionPersonal.encargado;
    turno.operadores = validacionPersonal.operadores;

    await turno.save();

    return res.status(200).json({
      exito: true,
      mensaje: 'Datos de los puestos y del turno actualizados correctamente.',
      turno: ocultarLiquidacionParaOperador(turno)
    });
  } catch (error) {
    console.error('[Controlador Turno] Error al actualizar datos del turno:', error);
    return res.status(400).json({
      exito: false,
      mensaje: error.message || 'Error al actualizar los datos del turno.'
    });
  }
};

/**
 * Cierra un turno en planta de forma simplificada (sin exigir lotes parciales ni contador de máquina).
 * El turno queda en estado "Cerrado" y "Pendiente de conteo" para que el Supervisor cargue
 * los números oficiales de producción y liquide la nómina.
 * PUT /api/turnos/:id/cerrar
 */
const cerrarTurno = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        exito: false,
        mensaje: 'El identificador del turno no es válido.'
      });
    }

    const turno = await Turno.findById(id);
    if (!turno) {
      return res.status(404).json({
        exito: false,
        mensaje: 'No se encontró el turno que intenta cerrar.'
      });
    }

    if (turno.estado === 'Cerrado') {
      return res.status(400).json({
        exito: false,
        mensaje: 'Este turno ya fue cerrado anteriormente.'
      });
    }

    const permiso = verificarControlDispositivo(turno, req);
    if (!permiso.autorizado) {
      return res.status(403).json({
        exito: false,
        mensaje: permiso.mensaje
      });
    }

    const ahora = new Date();
    const horaCierre = formatearHoraServidor(ahora);

    turno.fechaCierre = ahora;
    turno.horaCierre = horaCierre;
    turno.estado = 'Cerrado';

    // Si aún no fue auditado por el supervisor, las cifras permanecen en 0 ($0.00 en nómina)
    if (!turno.auditadoPorSupervisor) {
      turno.contadorMaquina = 0;
      turno.armadurasProcesadas = 0;
      turno.totalEstabilizadas = 0;
      turno.diferencia = 0;
    }

    await turno.save();

    return res.status(200).json({
      exito: true,
      mensaje: `Turno cerrado exitosamente a las ${horaCierre}. Listo para auditoría y conteo oficial del supervisor.`,
      turno: ocultarLiquidacionParaOperador(turno)
    });
  } catch (error) {
    console.error('[Controlador Turno] Error al cerrar turno:', error);
    return res.status(400).json({
      exito: false,
      mensaje: error.message || 'Error al cerrar el turno.'
    });
  }
};

// Alias terminarTurno para consistencia semántica
const terminarTurno = cerrarTurno;

/**
 * Mecanismo de Relevo / Emergencia (Sin Clave):
 * Transfiere el control del turno en progreso a un nuevo dispositivo actualizando tokenDispositivo.
 * PUT /api/turnos/:id/reclamar-control
 */
const reclamarControlTurno = async (req, res) => {
  try {
    const { id } = req.params;
    const { tokenDispositivo } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        exito: false,
        mensaje: 'El identificador del turno no es válido.'
      });
    }

    const turno = await Turno.findById(id);
    if (!turno) {
      return res.status(404).json({
        exito: false,
        mensaje: 'No se encontró el turno activo.'
      });
    }

    if (turno.estado === 'Cerrado') {
      return res.status(400).json({
        exito: false,
        mensaje: 'El turno ya fue cerrado y no puede reclamarse su control.'
      });
    }

    const nuevoToken =
      tokenDispositivo && String(tokenDispositivo).trim()
        ? String(tokenDispositivo).trim()
        : generarTokenDispositivoServidor();

    turno.tokenDispositivo = nuevoToken;
    await turno.save();

    return res.status(200).json({
      exito: true,
      mensaje: 'Control del turno transferido exitosamente a este dispositivo.',
      turno: ocultarLiquidacionParaOperador(turno)
    });
  } catch (error) {
    console.error('[Controlador Turno] Error al reclamar control del turno:', error);
    return res.status(400).json({
      exito: false,
      mensaje: error.message || 'No se pudo transferir el control del turno a este dispositivo.'
    });
  }
};

/**
 * Guarda y cierra en una sola operación un turno operado en respaldo local
 * cuando el dispositivo recupera la conexión. Queda en estado "Cerrado" pendiente de auditoría.
 * POST /api/turnos/cerrar-completo
 */
const guardarYCerrarTurnoDirecto = async (req, res) => {
  try {
    const {
      fecha,
      fechaApertura,
      horaApertura,
      tipoTurno,
      puestoMaquina,
      puestoAnillador,
      puestoEstabilizador,
      encargado,
      operadores,
      esProduccionInterna
    } = req.body;

    const validacionPersonal = normalizarYValidarPersonal({
      puestoMaquina,
      puestoAnillador,
      puestoEstabilizador,
      encargado,
      operadores,
      esProduccionInterna
    });
    if (!validacionPersonal.valido) {
      return res.status(400).json({
        exito: false,
        mensaje: validacionPersonal.mensaje
      });
    }

    const ahora = new Date();
    const horaPorDefecto = formatearHoraServidor(ahora);
    const fechaAperturaFinal = fechaApertura ? new Date(fechaApertura) : parsearFechaSegura(fecha);

    const nuevoTurnoCerrado = new Turno({
      fecha: parsearFechaSegura(fecha),
      fechaApertura: fechaAperturaFinal,
      horaApertura:
        horaApertura && String(horaApertura).trim()
          ? String(horaApertura).trim()
          : formatearHoraServidor(fechaAperturaFinal),
      fechaCierre: ahora,
      horaCierre: horaPorDefecto,
      tipoTurno,
      esProduccionInterna: validacionPersonal.esProduccionInterna,
      puestoMaquina: validacionPersonal.puestoMaquina,
      puestoAnillador: validacionPersonal.puestoAnillador,
      puestoEstabilizador: validacionPersonal.puestoEstabilizador,
      encargado: validacionPersonal.encargado,
      operadores: validacionPersonal.operadores,
      contadorMaquina: 0,
      armadurasProcesadas: 0,
      totalEstabilizadas: 0,
      diferencia: 0,
      auditadoPorSupervisor: false,
      estado: 'Cerrado'
    });

    await nuevoTurnoCerrado.save();

    return res.status(201).json({
      exito: true,
      mensaje: `Turno cerrado exitosamente a las ${horaPorDefecto}. Pendiente de conteo oficial del supervisor.`,
      turno: ocultarLiquidacionParaOperador(nuevoTurnoCerrado)
    });
  } catch (error) {
    console.error('[Controlador Turno] Error en cierre directo:', error);
    return res.status(400).json({
      exito: false,
      mensaje: error.message || 'Error al consolidar y cerrar el turno.'
    });
  }
};

/**
 * Verifica las credenciales (PIN/Contraseña) para el acceso al Panel de Supervisión.
 * POST /api/turnos/supervisor/autenticar
 */
const autenticarSupervisor = (req, res) => {
  const { clave } = req.body;
  const claveConfigurada = process.env.CLAVE_SUPERVISOR || '1234';

  if (!clave || String(clave).trim() !== String(claveConfigurada).trim()) {
    return res.status(401).json({
      exito: false,
      mensaje: 'Clave de supervisor incorrecta. Verifique e intente nuevamente.'
    });
  }

  return res.status(200).json({
    exito: true,
    mensaje: 'Acceso de supervisor concedido.'
  });
};

/**
 * Endpoint centralizado de Auditoría y Conteo Oficial del Supervisor (protegido con x-clave-supervisor).
 * Recibe `{ recibidasSinAnillar, dejadasSinAnillar, contadorMaquina, armadurasProcesadas, observacionesSupervisor }`,
 * marca `auditadoPorSupervisor: true`, dispara el hook `save()` para recalcular automáticamente
 * la liquidación de pagos del personal presente y devuelve el turno actualizado.
 * PUT /api/turnos/:id/auditar-produccion
 */
const auditarProduccionTurno = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      recibidasSinAnillar,
      dejadasSinAnillar,
      contadorMaquina,
      producidasMaquina,
      armadurasProcesadas,
      observacionesSupervisor,
      observacion
    } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        exito: false,
        mensaje: 'El identificador del turno no es válido.'
      });
    }

    const valorMaquinaRaw =
      contadorMaquina !== undefined ? contadorMaquina : producidasMaquina;
    const maquinaNum = Number(valorMaquinaRaw);
    const recibidasNum = Math.max(0, Math.round(Number(recibidasSinAnillar) || 0));
    const dejadasNum = Math.max(0, Math.round(Number(dejadasSinAnillar) || 0));

    if (
      valorMaquinaRaw === undefined ||
      valorMaquinaRaw === null ||
      valorMaquinaRaw === '' ||
      !Number.isFinite(maquinaNum) ||
      maquinaNum < 0
    ) {
      return res.status(400).json({
        exito: false,
        mensaje: 'Debe ingresar un valor numérico válido (mayor o igual a 0) para Producción Máquina.'
      });
    }

    const procesadasCalculadas = Math.max(0, recibidasNum + Math.round(maquinaNum) - dejadasNum);
    const procesadasFinalRaw =
      armadurasProcesadas !== undefined &&
      armadurasProcesadas !== null &&
      armadurasProcesadas !== ''
        ? Number(armadurasProcesadas)
        : procesadasCalculadas;

    if (!Number.isFinite(procesadasFinalRaw) || procesadasFinalRaw < 0) {
      return res.status(400).json({
        exito: false,
        mensaje:
          'Debe ingresar un valor numérico válido (mayor o igual a 0) para Armaduras Realizadas / Estabilizadas.'
      });
    }

    const turno = await Turno.findById(id);
    if (!turno) {
      return res.status(404).json({
        exito: false,
        mensaje: 'No se encontró el turno especificado para auditar.'
      });
    }

    const obsFinal =
      observacionesSupervisor !== undefined
        ? String(observacionesSupervisor || '').trim()
        : observacion !== undefined
        ? String(observacion || '').trim()
        : turno.observacionesSupervisor || '';

    const cantMaquinaFinal = Math.round(maquinaNum);
    const cantProcesadasFinal = Math.round(procesadasFinalRaw);
    const ahora = new Date();

    turno.recibidasSinAnillar = recibidasNum;
    turno.dejadasSinAnillar = dejadasNum;
    turno.contadorMaquina = cantMaquinaFinal;
    turno.armadurasProcesadas = cantProcesadasFinal;
    turno.totalEstabilizadas = cantProcesadasFinal;
    turno.observacionesSupervisor = obsFinal;
    turno.auditadoPorSupervisor = true;
    turno.fechaAuditoriaSupervisor = ahora;
    turno.controlSinAnillar = {
      recibidasSinAnillar: recibidasNum,
      producidasMaquina: cantMaquinaFinal,
      dejadasSinAnillar: dejadasNum,
      anilladasReales: cantProcesadasFinal,
      observacion: obsFinal,
      registrado: true,
      actualizadoEn: ahora
    };

    // Dispara pre('save') para recalcular automáticamente la liquidación de nómina
    await turno.save();

    const turnoRespuesta = normalizarObjetoTurnoRespuesta(
      turno.toObject ? turno.toObject() : { ...turno }
    );
    turnoRespuesta.liquidacion = calcularLiquidacionTurno(turnoRespuesta);

    return res.status(200).json({
      exito: true,
      mensaje: 'Conteo oficial guardado y liquidación del turno recalculada correctamente.',
      turno: turnoRespuesta
    });
  } catch (error) {
    console.error('[Controlador Turno] Error al auditar producción del turno:', error);
    return res.status(400).json({
      exito: false,
      mensaje: error.message || 'No se pudo guardar el conteo oficial del turno.'
    });
  }
};

/**
 * Obtiene el historial filtrable de turnos y calcula métricas clave de supervisión
 * 100% alimentadas por los conteos oficiales auditados por el supervisor.
 * GET /api/turnos/supervisor/estadisticas
 */
const obtenerEstadisticasEHistorial = async (req, res) => {
  try {
    const { fechaInicio, fechaFin, tipoTurno, estado } = req.query;

    const filtro = {};

    if (tipoTurno && tipoTurno !== 'Todos') {
      filtro.tipoTurno = tipoTurno;
    }

    if (estado && estado !== 'Todos') {
      filtro.estado = estado;
    }

    if (fechaInicio || fechaFin) {
      filtro.fecha = {};
      if (fechaInicio) {
        filtro.fecha.$gte = new Date(`${fechaInicio}T00:00:00.000`);
      }
      if (fechaFin) {
        filtro.fecha.$lte = new Date(`${fechaFin}T23:59:59.999`);
      }
    }

    const turnosFiltrados = await Turno.find(filtro).sort({ fecha: -1, createdAt: -1 });

    let totalArmadurasPeriodo = 0;
    let totalMaquinaPeriodo = 0;
    let diferenciaTotalPeriodo = 0;
    let totalNominaPeriodo = 0;

    const comparativaTurnos = {
      primerTurno: {
        cantidadTurnos: 0,
        turnosAuditados: 0,
        totalEstabilizadas: 0,
        totalMaquina: 0,
        diferencia: 0,
        rendimiento: 0,
        totalNomina: 0
      },
      segundoTurno: {
        cantidadTurnos: 0,
        turnosAuditados: 0,
        totalEstabilizadas: 0,
        totalMaquina: 0,
        diferencia: 0,
        rendimiento: 0,
        totalNomina: 0
      }
    };

    const turnosNormalizados = turnosFiltrados.map((docTurno) => {
      const turnoBase = docTurno.toObject ? docTurno.toObject() : docTurno;
      const turno = normalizarObjetoTurnoRespuesta(turnoBase);
      const estaAuditado = Boolean(turno.auditadoPorSupervisor);
      const procesadas = estaAuditado ? Number(turno.armadurasProcesadas) || 0 : 0;
      const maquina = estaAuditado ? Number(turno.contadorMaquina) || 0 : 0;
      const dif = estaAuditado ? maquina - procesadas : 0;
      const liquidacion = calcularLiquidacionTurno(turno);
      const nominaTurno = estaAuditado ? Number(liquidacion.totalNominaTurno) || 0 : 0;

      turno.liquidacion = liquidacion;

      const grupo =
        turno.tipoTurno === 'Primer Turno'
          ? comparativaTurnos.primerTurno
          : comparativaTurnos.segundoTurno;

      grupo.cantidadTurnos += 1;

      if (estaAuditado) {
        totalArmadurasPeriodo += procesadas;
        totalMaquinaPeriodo += maquina;
        diferenciaTotalPeriodo += dif;
        totalNominaPeriodo = Number((totalNominaPeriodo + nominaTurno).toFixed(2));

        grupo.turnosAuditados += 1;
        grupo.totalEstabilizadas += procesadas;
        grupo.totalMaquina += maquina;
        grupo.diferencia += dif;
        grupo.totalNomina = Number((grupo.totalNomina + nominaTurno).toFixed(2));
      }

      return turno;
    });

    if (comparativaTurnos.primerTurno.totalMaquina > 0) {
      comparativaTurnos.primerTurno.rendimiento = Number(
        (
          (comparativaTurnos.primerTurno.totalEstabilizadas /
            comparativaTurnos.primerTurno.totalMaquina) *
          100
        ).toFixed(1)
      );
    }

    if (comparativaTurnos.segundoTurno.totalMaquina > 0) {
      comparativaTurnos.segundoTurno.rendimiento = Number(
        (
          (comparativaTurnos.segundoTurno.totalEstabilizadas /
            comparativaTurnos.segundoTurno.totalMaquina) *
          100
        ).toFixed(1)
      );
    }

    const rendimientoPorcentaje =
      totalMaquinaPeriodo > 0
        ? Number(((totalArmadurasPeriodo / totalMaquinaPeriodo) * 100).toFixed(1))
        : 0;

    return res.status(200).json({
      exito: true,
      metricas: {
        totalEstabilizadasPeriodo: totalArmadurasPeriodo,
        totalMaquinaPeriodo,
        diferenciaTotalPeriodo,
        rendimientoPorcentaje,
        totalNominaPeriodo,
        cantidadTurnosPeriodo: turnosNormalizados.length,
        comparativaTurnos
      },
      turnos: turnosNormalizados
    });
  } catch (error) {
    console.error('[Controlador Turno] Error al obtener estadísticas de supervisor:', error);
    return res.status(500).json({
      exito: false,
      mensaje: 'Error al consultar las estadísticas e historial de supervisión.',
      error: error.message
    });
  }
};

/**
 * Registra o actualiza con flexibilidad total el "Control de Armaduras Sin Anillar"
 * desde la Pestaña 1 del Panel de Supervisión, sincronizando automáticamente el documento `Turno`
 * (`recibidasSinAnillar`, `dejadasSinAnillar`, `contadorMaquina`, `armadurasProcesadas`,
 * `auditadoPorSupervisor: true`) y disparando el recálculo inmediato de la nómina.
 * PUT /api/turnos/supervisor/:id/control-sin-anillar
 */
const actualizarControlSinAnillar = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      recibidasSinAnillar,
      producidasMaquina,
      contadorMaquina,
      dejadasSinAnillar,
      armadurasProcesadas,
      observacionesSupervisor,
      observacion
    } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        exito: false,
        mensaje: 'El identificador del turno no es válido.'
      });
    }

    const turno = await Turno.findById(id);
    if (!turno) {
      return res.status(404).json({
        exito: false,
        mensaje: 'No se encontró el turno especificado para registrar el control sin anillar.'
      });
    }

    const recibidasNum = Math.max(0, Math.round(Number(recibidasSinAnillar) || 0));
    const maquinaRaw =
      contadorMaquina !== undefined ? contadorMaquina : producidasMaquina;
    const producidasNum = Math.max(0, Math.round(Number(maquinaRaw) || 0));
    const dejadasNum = Math.max(0, Math.round(Number(dejadasSinAnillar) || 0));

    const anilladasFormula = Math.max(0, recibidasNum + producidasNum - dejadasNum);
    const procesadasFinal =
      armadurasProcesadas !== undefined &&
      armadurasProcesadas !== null &&
      armadurasProcesadas !== ''
        ? Math.max(0, Math.round(Number(armadurasProcesadas) || 0))
        : anilladasFormula;

    const obsFinal =
      observacionesSupervisor !== undefined
        ? String(observacionesSupervisor || '').trim()
        : observacion !== undefined
        ? String(observacion || '').trim()
        : '';

    const ahora = new Date();

    // Sincronización directa con el documento Turno para alimentar Pestañas 2 y 3
    turno.recibidasSinAnillar = recibidasNum;
    turno.dejadasSinAnillar = dejadasNum;
    turno.contadorMaquina = producidasNum;
    turno.armadurasProcesadas = procesadasFinal;
    turno.totalEstabilizadas = procesadasFinal;
    turno.observacionesSupervisor = obsFinal;
    turno.auditadoPorSupervisor = true;
    turno.fechaAuditoriaSupervisor = ahora;
    turno.controlSinAnillar = {
      recibidasSinAnillar: recibidasNum,
      producidasMaquina: producidasNum,
      dejadasSinAnillar: dejadasNum,
      anilladasReales: procesadasFinal,
      observacion: obsFinal,
      registrado: true,
      actualizadoEn: ahora
    };

    // Dispara pre('save') recalculando inmediatamente la liquidación del personal presente
    await turno.save();

    const turnoRespuesta = normalizarObjetoTurnoRespuesta(
      turno.toObject ? turno.toObject() : { ...turno }
    );
    turnoRespuesta.liquidacion = calcularLiquidacionTurno(turnoRespuesta);

    return res.status(200).json({
      exito: true,
      mensaje:
        'Conteo sin anillar guardado, turno auditado y nómina recalculada correctamente.',
      turno: turnoRespuesta
    });
  } catch (error) {
    console.error('[Controlador Turno] Error al guardar control sin anillar:', error);
    return res.status(400).json({
      exito: false,
      mensaje: error.message || 'No se pudo guardar el control de armaduras sin anillar.'
    });
  }
};

module.exports = {
  obtenerTurnoActivo,
  iniciarTurno,
  actualizarDatosTurno,
  cerrarTurno,
  terminarTurno,
  reclamarControlTurno,
  guardarYCerrarTurnoDirecto,
  autenticarSupervisor,
  auditarProduccionTurno,
  obtenerEstadisticasEHistorial,
  actualizarControlSinAnillar
};
