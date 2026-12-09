/**
 * Utilidad centralizada para:
 * - Manejo seguro de fechas locales y cálculo de duración de turnos
 * - Normalización de los 3 puestos de línea (Máquina, Anillador, Estabilizador)
 * - Lectura de conteos oficiales auditados por el supervisor (`contadorMaquina` y `armadurasProcesadas`)
 * - Liquidación de nómina por producción ($0.35 máquina / $0.30 estabilizado)
 * - Exportación del consolidado auditado a un archivo CSV compatible con Excel
 */

export const TARIFA_MAQUINA_USD = 0.35;
export const TARIFA_ESTABILIZADA_USD = 0.30;

const VALORES_INASISTENCIA_CLIENTE = new Set([
  '',
  'null',
  'undefined',
  'no vino',
  'falta',
  'sin asignar',
  'ninguno',
  '[-- no vino / sin asignar --]'
]);

const normalizarPuestoIndividualCliente = (puestoRaw, tarifaPorDefecto) => {
  if (!puestoRaw || typeof puestoRaw !== 'object') {
    const nombreLimpio = typeof puestoRaw === 'string' ? puestoRaw.trim() : '';
    const esAusente =
      !nombreLimpio || VALORES_INASISTENCIA_CLIENTE.has(nombreLimpio.toLowerCase());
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
  const esNombreAusente =
    !nombreLimpio || VALORES_INASISTENCIA_CLIENTE.has(nombreLimpio.toLowerCase());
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
 * Extrae y normaliza los 3 puestos operativos del turno (`puestoMaquina`, `puestoAnillador`, `puestoEstabilizador`),
 * manteniendo compatibilidad hacia atrás con registros históricos que solo tengan `encargado` y `operadores`.
 */
export const obtenerPuestosNormalizadosTurno = (turno) => {
  if (!turno) {
    return {
      puestoMaquina: { trabajador: null, asistio: false, tarifa: TARIFA_MAQUINA_USD },
      puestoAnillador: { trabajador: null, asistio: false, tarifa: TARIFA_ESTABILIZADA_USD },
      puestoEstabilizador: { trabajador: null, asistio: false, tarifa: TARIFA_ESTABILIZADA_USD }
    };
  }

  const opsLegados = Array.isArray(turno.operadores) ? turno.operadores.filter(Boolean) : [];
  const tienePuestosExplicitos =
    (turno.puestoMaquina &&
      (turno.puestoMaquina.trabajador || turno.puestoMaquina.asistio)) ||
    (turno.puestoAnillador &&
      (turno.puestoAnillador.trabajador || turno.puestoAnillador.asistio)) ||
    (turno.puestoEstabilizador &&
      (turno.puestoEstabilizador.trabajador || turno.puestoEstabilizador.asistio));

  if (!tienePuestosExplicitos && (turno.encargado || opsLegados.length > 0)) {
    return {
      puestoMaquina: normalizarPuestoIndividualCliente(turno.encargado, TARIFA_MAQUINA_USD),
      puestoAnillador: normalizarPuestoIndividualCliente(
        opsLegados[0] || null,
        TARIFA_ESTABILIZADA_USD
      ),
      puestoEstabilizador: normalizarPuestoIndividualCliente(
        opsLegados[1] || null,
        TARIFA_ESTABILIZADA_USD
      )
    };
  }

  return {
    puestoMaquina: normalizarPuestoIndividualCliente(turno.puestoMaquina, TARIFA_MAQUINA_USD),
    puestoAnillador: normalizarPuestoIndividualCliente(
      turno.puestoAnillador,
      TARIFA_ESTABILIZADA_USD
    ),
    puestoEstabilizador: normalizarPuestoIndividualCliente(
      turno.puestoEstabilizador,
      TARIFA_ESTABILIZADA_USD
    )
  };
};

/**
 * Obtiene el conteo oficial de armaduras procesadas/estabilizadas ingresado por el supervisor.
 */
export const obtenerArmadurasProcesadasTurno = (turno) => {
  if (!turno) return 0;
  if (turno.armadurasProcesadas !== undefined && turno.armadurasProcesadas !== null) {
    return Math.max(0, Number(turno.armadurasProcesadas) || 0);
  }
  return Math.max(0, Number(turno.totalEstabilizadas) || 0);
};

/**
 * Obtiene el valor oficial de Armaduras Recibidas Sin Anillar del turno.
 */
export const obtenerRecibidasSinAnillarTurno = (turno) => {
  if (!turno) return 0;
  if (turno.recibidasSinAnillar !== undefined && turno.recibidasSinAnillar !== null) {
    return Math.max(0, Number(turno.recibidasSinAnillar) || 0);
  }
  return Math.max(0, Number(turno.controlSinAnillar?.recibidasSinAnillar) || 0);
};

/**
 * Obtiene el valor oficial de Armaduras Dejadas Sin Anillar del turno.
 */
export const obtenerDejadasSinAnillarTurno = (turno) => {
  if (!turno) return 0;
  if (turno.dejadasSinAnillar !== undefined && turno.dejadasSinAnillar !== null) {
    return Math.max(0, Number(turno.dejadasSinAnillar) || 0);
  }
  return Math.max(0, Number(turno.controlSinAnillar?.dejadasSinAnillar) || 0);
};

/**
 * Determina si un turno ya cuenta con cifras oficiales cargadas/auditadas por el supervisor.
 */
export const esTurnoAuditado = (turno) => {
  if (!turno) return false;
  if (turno.auditadoPorSupervisor === true) return true;
  const cantMaquina = Math.max(0, Number(turno.contadorMaquina) || 0);
  const cantProcesadas = obtenerArmadurasProcesadasTurno(turno);
  return turno.auditadoPorSupervisor === undefined && (cantMaquina > 0 || cantProcesadas > 0);
};

/**
 * Devuelve un resumen legible de los trabajadores presentes en el turno.
 */
export const obtenerResumenEquipoTurno = (turno) => {
  if (!turno) return 'Sin personal asignado';
  const { puestoMaquina, puestoAnillador, puestoEstabilizador } =
    obtenerPuestosNormalizadosTurno(turno);

  const presentes = [];
  if (puestoMaquina.asistio && puestoMaquina.trabajador) {
    presentes.push(`${puestoMaquina.trabajador} (Máquina)`);
  }
  if (puestoAnillador.asistio && puestoAnillador.trabajador) {
    presentes.push(`${puestoAnillador.trabajador} (Anillador)`);
  }
  if (puestoEstabilizador.asistio && puestoEstabilizador.trabajador) {
    presentes.push(`${puestoEstabilizador.trabajador} (Estabilizador)`);
  }

  if (turno.esProduccionInterna) {
    return presentes.length > 0
      ? `${presentes.join(' · ')} (Producción Interna / Sin Nómina)`
      : 'Producción Interna / Supervisor (Sin Nómina)';
  }

  return presentes.length > 0 ? presentes.join(' · ') : 'Sin personal presente';
};

const escaparValorCSV = (valor) => {
  if (valor === null || valor === undefined) return '""';
  const texto = String(valor).replace(/"/g, '""');
  return `"${texto}"`;
};

/**
 * Formatea un valor numérico a moneda en dólares estadounidenses con formato $0.00.
 */
export const formatearMonedaUSD = (monto) => {
  const numero = Number(monto) || 0;
  return `$${numero.toFixed(2)}`;
};

/**
 * Calcula la liquidación oficial de mano de obra del turno usando EXCLUSIVAMENTE
 * `contadorMaquina` y `armadurasProcesadas` ingresados por el supervisor (o overrides en vivo del modal).
 * - Si `esProduccionInterna === true`: $0.00.
 * - Si no está auditado y ambos conteos son 0 (sin overrides): $0.00.
 * - Puesto Máquina presente: `contadorMaquina * $0.35` (+ `armadurasProcesadas * $0.30` si trabajó solo y > 0).
 * - Puesto Anillador presente: `armadurasProcesadas * $0.30`.
 * - Puesto Estabilizador presente: `armadurasProcesadas * $0.30`.
 */
export const calcularLiquidacionTurnoCliente = (
  turno,
  contadorMaquinaOverride = null,
  armadurasProcesadasOverride = null
) => {
  if (!turno || turno.esProduccionInterna === true) {
    return {
      tarifaMaquina: TARIFA_MAQUINA_USD,
      tarifaEstabilizada: TARIFA_ESTABILIZADA_USD,
      pagosPersonal: [],
      totalNominaTurno: 0
    };
  }

  const hayOverride =
    (contadorMaquinaOverride !== null && contadorMaquinaOverride !== undefined) ||
    (armadurasProcesadasOverride !== null && armadurasProcesadasOverride !== undefined);

  const cantidadMaquina =
    contadorMaquinaOverride !== null && contadorMaquinaOverride !== undefined
      ? Math.max(0, Number(contadorMaquinaOverride) || 0)
      : Math.max(0, Number(turno.contadorMaquina) || 0);

  const cantidadProcesadas =
    armadurasProcesadasOverride !== null && armadurasProcesadasOverride !== undefined
      ? Math.max(0, Number(armadurasProcesadasOverride) || 0)
      : obtenerArmadurasProcesadasTurno(turno);

  const auditado = hayOverride || esTurnoAuditado(turno);

  if (!auditado && cantidadMaquina === 0 && cantidadProcesadas === 0) {
    return {
      tarifaMaquina: TARIFA_MAQUINA_USD,
      tarifaEstabilizada: TARIFA_ESTABILIZADA_USD,
      pagosPersonal: [],
      totalNominaTurno: 0
    };
  }

  const tarifaMaq = TARIFA_MAQUINA_USD;
  const tarifaEst = TARIFA_ESTABILIZADA_USD;

  const { puestoMaquina, puestoAnillador, puestoEstabilizador } =
    obtenerPuestosNormalizadosTurno(turno);

  const maquinaPresente = Boolean(puestoMaquina.asistio && puestoMaquina.trabajador);
  const anilladorPresente = Boolean(puestoAnillador.asistio && puestoAnillador.trabajador);
  const estabilizadorPresente = Boolean(
    puestoEstabilizador.asistio && puestoEstabilizador.trabajador
  );

  const pagoMaquinaBase = Number((cantidadMaquina * tarifaMaq).toFixed(2));
  const pagoEstabilizadoBase = Number((cantidadProcesadas * tarifaEst).toFixed(2));

  const pagosPersonal = [];

  // 1. Puesto Máquina (Encargado)
  if (maquinaPresente) {
    const trabajaCompletamenteSolo = !anilladorPresente && !estabilizadorPresente;
    if (trabajaCompletamenteSolo && cantidadProcesadas > 0) {
      const montoSolo = Number((pagoMaquinaBase + pagoEstabilizadoBase).toFixed(2));
      pagosPersonal.push({
        nombre: puestoMaquina.trabajador,
        puesto: 'Máquina',
        rol: 'Máquina (Encargado)',
        asistio: true,
        concepto: 'Máquina + Estabilizado',
        detalleBase: `${cantidadMaquina} máq. ($${pagoMaquinaBase.toFixed(2)}) + ${cantidadProcesadas} est. ($${pagoEstabilizadoBase.toFixed(2)})`,
        montoPagar: montoSolo
      });
    } else {
      pagosPersonal.push({
        nombre: puestoMaquina.trabajador,
        puesto: 'Máquina',
        rol: 'Máquina (Encargado)',
        asistio: true,
        concepto: 'Máquina',
        detalleBase: `${cantidadMaquina} armaduras × $${tarifaMaq.toFixed(2)}`,
        montoPagar: pagoMaquinaBase
      });
    }
  }

  // 2. Puesto Anillador
  if (anilladorPresente) {
    pagosPersonal.push({
      nombre: puestoAnillador.trabajador,
      puesto: 'Anillador',
      rol: 'Anillador',
      asistio: true,
      concepto: 'Estabilizado',
      detalleBase: `${cantidadProcesadas} armaduras × $${tarifaEst.toFixed(2)}`,
      montoPagar: pagoEstabilizadoBase
    });
  }

  // 3. Puesto Estabilizador
  if (estabilizadorPresente) {
    pagosPersonal.push({
      nombre: puestoEstabilizador.trabajador,
      puesto: 'Estabilizador',
      rol: 'Estabilizador',
      asistio: true,
      concepto: 'Estabilizado',
      detalleBase: `${cantidadProcesadas} armaduras × $${tarifaEst.toFixed(2)}`,
      montoPagar: pagoEstabilizadoBase
    });
  }

  const totalNominaTurno = Number(
    pagosPersonal
      .filter((p) => p.asistio !== false)
      .reduce((acc, p) => acc + (Number(p.montoPagar) || 0), 0)
      .toFixed(2)
  );

  return {
    tarifaMaquina: tarifaMaq,
    tarifaEstabilizada: tarifaEst,
    pagosPersonal,
    totalNominaTurno
  };
};

/**
 * Convierte cualquier valor de fecha (Date, ISO o YYYY-MM-DD) a formato local YYYY-MM-DD
 * evitando desfases de un día por conversión a UTC.
 */
export const obtenerFechaLocalISO = (fechaEntrada = new Date()) => {
  if (!fechaEntrada) return '';
  if (typeof fechaEntrada === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fechaEntrada.trim())) {
    return fechaEntrada.trim();
  }
  const fecha = new Date(fechaEntrada);
  if (Number.isNaN(fecha.getTime())) return '';
  const anio = fecha.getFullYear();
  const mes = String(fecha.getMonth() + 1).padStart(2, '0');
  const dia = String(fecha.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
};

/**
 * Formatea una fecha incluyendo el día de la semana en español con la primera letra en mayúscula
 * (ej. "Sábado, 24/10/2026") preservando el día local sin desfase UTC.
 */
export const formatearFechaConDia = (fechaStr) => {
  if (!fechaStr) return '-';
  const cadenaNormalizada =
    typeof fechaStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fechaStr.trim())
      ? `${fechaStr.trim()}T12:00:00`
      : fechaStr;

  const fecha = new Date(cadenaNormalizada);
  if (Number.isNaN(fecha.getTime())) return '-';
  const opciones = {
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  };
  const texto = new Intl.DateTimeFormat('es-VE', opciones).format(fecha);
  return texto.charAt(0).toUpperCase() + texto.slice(1);
};

export const formatearFechaLegible = formatearFechaConDia;

/**
 * Calcula el tiempo total trabajado entre la apertura y el cierre del turno.
 */
export const calcularDuracionTurno = (turno) => {
  if (!turno) return '-';
  const inicioRaw = turno.fechaApertura || turno.createdAt;
  const finRaw = turno.estado === 'Cerrado' ? turno.fechaCierre || turno.updatedAt : new Date();

  if (!inicioRaw || !finRaw) return '-';

  const inicio = new Date(inicioRaw);
  const fin = new Date(finRaw);
  if (Number.isNaN(inicio.getTime()) || Number.isNaN(fin.getTime())) return '-';

  const diferenciaMs = Math.max(0, fin.getTime() - inicio.getTime());
  const totalMinutos = Math.floor(diferenciaMs / 60000);
  const horas = Math.floor(totalMinutos / 60);
  const minutos = totalMinutos % 60;

  if (horas === 0) {
    return `${minutos} min`;
  }
  return `${horas}h ${String(minutos).padStart(2, '0')}m`;
};

/**
 * Genera y descarga un archivo CSV compatible con Excel con el consolidado auditado
 * por el supervisor (Producción Máquina, Armaduras Realizadas, Diferencia, Liquidación y
 * Resumen Acumulado de Nómina a Transferir por Trabajador).
 */
export const exportarTurnosAExcelCSV = (turnos = [], etiquetaFiltro = 'resumen_supervisor') => {
  if (!Array.isArray(turnos) || turnos.length === 0) {
    alert('No hay registros de turnos disponibles para exportar.');
    return;
  }

  const SEPARADOR = ';';

  const encabezadosResumen = [
    'Fecha',
    'Tipo de Turno',
    'Estado Turno',
    'Estado Auditoría',
    'Hora Apertura',
    'Hora Cierre',
    'Tiempo Trabajado',
    'Puesto Máquina (Encargado)',
    'Puesto Anillador',
    'Puesto Estabilizador',
    'Recibidas Sin Anillar',
    'Máquina',
    'Dejadas Sin Anillar',
    'Realizadas / Estabilizadas',
    'Costo Mano de Obra ($ USD)',
    'Desglose de Pagos por Trabajador',
    'Observaciones del Supervisor'
  ];

  const mapaNominaTrabajadores = {};

  const filasResumen = turnos.map((turno) => {
    const fechaFormateada = formatearFechaLegible(turno.fecha);
    const estaCerrado = turno.estado === 'Cerrado';
    const auditado = esTurnoAuditado(turno);
    const horaApertura = turno.horaApertura || '-';
    const horaCierre = estaCerrado ? turno.horaCierre || '-' : 'En curso';
    const duracion = calcularDuracionTurno(turno);
    const { puestoMaquina, puestoAnillador, puestoEstabilizador } =
      obtenerPuestosNormalizadosTurno(turno);

    const textoMaquina =
      puestoMaquina.asistio && puestoMaquina.trabajador
        ? puestoMaquina.trabajador
        : 'Falta / Sin asignar';
    const textoAnillador =
      puestoAnillador.asistio && puestoAnillador.trabajador
        ? puestoAnillador.trabajador
        : 'Falta / Sin asignar';
    const textoEstabilizador =
      puestoEstabilizador.asistio && puestoEstabilizador.trabajador
        ? puestoEstabilizador.trabajador
        : 'Falta / Sin asignar';

    const cantRecibidas = auditado ? obtenerRecibidasSinAnillarTurno(turno) : 0;
    const cantMaquina = auditado ? Math.max(0, Number(turno.contadorMaquina) || 0) : 0;
    const cantDejadas = auditado ? obtenerDejadasSinAnillarTurno(turno) : 0;
    const cantProcesadas = auditado ? obtenerArmadurasProcesadasTurno(turno) : 0;

    const liquidacion = auditado ? calcularLiquidacionTurnoCliente(turno) : null;
    const costoNomina = auditado
      ? formatearMonedaUSD(liquidacion.totalNominaTurno)
      : formatearMonedaUSD(0);

    if (auditado && liquidacion && !turno.esProduccionInterna) {
      liquidacion.pagosPersonal.forEach((pago) => {
        if (pago.asistio === false || !pago.nombre) return;
        if (!mapaNominaTrabajadores[pago.nombre]) {
          mapaNominaTrabajadores[pago.nombre] = {
            nombre: pago.nombre,
            turnos: 0,
            armaduras: 0,
            monto: 0
          };
        }
        const reg = mapaNominaTrabajadores[pago.nombre];
        reg.turnos += 1;
        if (pago.concepto === 'Máquina + Estabilizado') {
          reg.armaduras += cantMaquina + cantProcesadas;
        } else if (pago.concepto === 'Máquina') {
          reg.armaduras += cantMaquina;
        } else {
          reg.armaduras += cantProcesadas;
        }
        reg.monto = Number((reg.monto + (Number(pago.montoPagar) || 0)).toFixed(2));
      });
    }

    const desglosePagos = !auditado
      ? 'Pendiente de conteo oficial del supervisor'
      : turno.esProduccionInterna
      ? 'Producción Interna / Supervisor (Sin Nómina: $0.00)'
      : liquidacion.pagosPersonal
          .map(
            (p) => `${p.nombre} (${p.rol} - ${p.concepto}): ${formatearMonedaUSD(p.montoPagar)}`
          )
          .join(' | ');

    return [
      fechaFormateada,
      turno.tipoTurno,
      turno.estado,
      auditado ? 'Auditado / Liquidado' : 'Pendiente de conteo',
      horaApertura,
      horaCierre,
      duracion,
      textoMaquina,
      textoAnillador,
      textoEstabilizador,
      auditado ? cantRecibidas : 'Pendiente',
      auditado ? cantMaquina : 'Pendiente',
      auditado ? cantDejadas : 'Pendiente',
      auditado ? cantProcesadas : 'Pendiente',
      costoNomina,
      desglosePagos,
      turno.observacionesSupervisor || ''
    ]
      .map(escaparValorCSV)
      .join(SEPARADOR);
  });

  // Segunda sección: Resumen Consolidado de Nómina a Transferir por Trabajador
  const encabezadosTrabajadores = [
    'Nombre del Trabajador',
    'Turnos Trabajados (Auditados)',
    'Total Armaduras Realizadas',
    'Monto Total a Transferir ($ USD)'
  ];

  const listaNomina = Object.values(mapaNominaTrabajadores).sort(
    (a, b) => b.monto - a.monto || a.nombre.localeCompare(b.nombre)
  );

  const filasTrabajadores = listaNomina.map((t) =>
    [t.nombre, t.turnos, t.armaduras, formatearMonedaUSD(t.monto)]
      .map(escaparValorCSV)
      .join(SEPARADOR)
  );

  const contenidoCSV = [
    '"REPORTE OFICIAL DE PRODUCCIÓN AUDITADA Y LIQUIDACIÓN DE NÓMINA - CONTROL DE ARMADURAS"',
    `"Fecha de generación:";"${new Date().toLocaleString('es-ES')}"`,
    '',
    '"1. CONSOLIDADO DE TURNOS AUDITADOS POR EL SUPERVISOR"',
    encabezadosResumen.map(escaparValorCSV).join(SEPARADOR),
    ...filasResumen,
    '',
    '"2. RESUMEN POR TRABAJADOR (NÓMINA ACUMULADA A TRANSFERIR)"',
    encabezadosTrabajadores.map(escaparValorCSV).join(SEPARADOR),
    ...filasTrabajadores
  ].join('\r\n');

  const blob = new Blob(['\uFEFF' + contenidoCSV], {
    type: 'text/csv;charset=utf-8;'
  });

  const url = URL.createObjectURL(blob);
  const enlace = document.createElement('a');
  const fechaArchivo = obtenerFechaLocalISO(new Date());

  enlace.href = url;
  enlace.setAttribute('download', `reporte_armaduras_${etiquetaFiltro}_${fechaArchivo}.csv`);
  document.body.appendChild(enlace);
  enlace.click();
  document.body.removeChild(enlace);
  URL.revokeObjectURL(url);
};
