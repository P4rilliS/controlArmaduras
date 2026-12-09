/**
 * Servicio de comunicación con el backend REST API para la gestión
 * simplificada de turnos en planta (apertura y cierre), control por sesión
 * de dispositivo y auditoría/liquidación centralizada del Panel de Supervisión.
 */
const URL_BASE_API = import.meta.env.VITE_API_URL || '/api/turnos';

/**
 * Clave oficial en localStorage donde se almacena el token maestro del dispositivo activo.
 */
export const CLAVE_TOKEN_TURNO_ACTIVO = 'token_turno_activo';

/**
 * Genera un identificador único aleatorio para vincular el turno al dispositivo actual.
 */
export const generarTokenDispositivo = () => {
  if (
    typeof window !== 'undefined' &&
    window.crypto &&
    typeof window.crypto.randomUUID === 'function'
  ) {
    return window.crypto.randomUUID();
  }
  return `disp-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
};

/**
 * Obtiene el token de dispositivo almacenado en el localStorage de este navegador.
 */
export const obtenerTokenLocalDispositivo = () => {
  try {
    return localStorage.getItem(CLAVE_TOKEN_TURNO_ACTIVO) || '';
  } catch {
    return '';
  }
};

/**
 * Construye las cabeceras HTTP incluyendo el token de dispositivo local.
 */
const obtenerCabecerasConToken = (cabecerasExtra = {}) => {
  const tokenLocal = obtenerTokenLocalDispositivo();
  return {
    'Content-Type': 'application/json',
    ...(tokenLocal ? { 'x-token-dispositivo': tokenLocal } : {}),
    ...cabecerasExtra
  };
};

/**
 * Función auxiliar para procesar las respuestas HTTP en formato JSON.
 */
const procesarRespuesta = async (respuesta) => {
  const datos = await respuesta.json().catch(() => ({}));
  if (!respuesta.ok) {
    const error = new Error(datos.mensaje || 'Error de comunicación con el servidor.');
    if (datos.turno) {
      error.turnoActivo = datos.turno;
    }
    throw error;
  }
  return datos;
};

/**
 * Consulta si existe un turno en estado "En Progreso" en la base de datos.
 */
export const consultarTurnoActivo = async () => {
  const respuesta = await fetch(`${URL_BASE_API}/activo`);
  return procesarRespuesta(respuesta);
};

/**
 * Inicia un nuevo turno de producción en estado "En Progreso" enviando el tokenDispositivo.
 */
export const crearNuevoTurno = async (datosTurno) => {
  const respuesta = await fetch(URL_BASE_API, {
    method: 'POST',
    headers: obtenerCabecerasConToken(),
    body: JSON.stringify(datosTurno)
  });
  return procesarRespuesta(respuesta);
};

/**
 * Transfiere el control del turno en progreso a este dispositivo (Mecanismo de Relevo / Emergencia).
 */
export const reclamarControlDispositivo = async (idTurno, tokenDispositivo) => {
  const respuesta = await fetch(`${URL_BASE_API}/${idTurno}/reclamar-control`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tokenDispositivo })
  });
  return procesarRespuesta(respuesta);
};

/**
 * Actualiza los metadatos del turno (tipoTurno y puestos) mientras el turno permanece "En Progreso".
 */
export const actualizarMetadatosTurno = async (idTurno, datosTurno) => {
  const respuesta = await fetch(`${URL_BASE_API}/${idTurno}/datos`, {
    method: 'PUT',
    headers: obtenerCabecerasConToken(),
    body: JSON.stringify(datosTurno)
  });
  return procesarRespuesta(respuesta);
};

/**
 * Cierra el turno activo en planta sin exigir lotes parciales ni contador de máquina.
 * El turno pasa a estado "Cerrado" (pendiente de conteo oficial del supervisor).
 */
export const finalizarTurnoActivo = async (idTurno) => {
  const respuesta = await fetch(`${URL_BASE_API}/${idTurno}/cerrar`, {
    method: 'PUT',
    headers: obtenerCabecerasConToken(),
    body: JSON.stringify({})
  });
  return procesarRespuesta(respuesta);
};

/**
 * Guarda y cierra directamente un turno operado en respaldo local al recuperar conexión.
 */
export const guardarYCerrarTurnoCompleto = async (datosCompletos) => {
  const respuesta = await fetch(`${URL_BASE_API}/cerrar-completo`, {
    method: 'POST',
    headers: obtenerCabecerasConToken(),
    body: JSON.stringify(datosCompletos)
  });
  return procesarRespuesta(respuesta);
};

/**
 * Verifica el PIN o contraseña de acceso al Panel Exclusivo del Supervisor.
 */
export const verificarPinSupervisor = async (clave) => {
  const respuesta = await fetch(`${URL_BASE_API}/supervisor/autenticar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clave })
  });
  return procesarRespuesta(respuesta);
};

/**
 * Obtiene las métricas clave y el historial filtrable de turnos para el Panel de Supervisor.
 */
export const obtenerDatosSupervisor = async (claveSupervisor = '', filtros = {}) => {
  const parametros = new URLSearchParams();
  if (filtros.fechaInicio) parametros.append('fechaInicio', filtros.fechaInicio);
  if (filtros.fechaFin) parametros.append('fechaFin', filtros.fechaFin);
  if (filtros.tipoTurno && filtros.tipoTurno !== 'Todos') {
    parametros.append('tipoTurno', filtros.tipoTurno);
  }
  if (filtros.estado && filtros.estado !== 'Todos') {
    parametros.append('estado', filtros.estado);
  }

  const cadenaConsulta = parametros.toString() ? `?${parametros.toString()}` : '';

  const respuesta = await fetch(`${URL_BASE_API}/supervisor/estadisticas${cadenaConsulta}`, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(claveSupervisor ? { 'x-clave-supervisor': claveSupervisor } : {})
    }
  });
  return procesarRespuesta(respuesta);
};

/**
 * Audita y guarda el conteo oficial del supervisor (Producción Máquina y Armaduras Realizadas)
 * disparando la liquidación automática de nómina en el backend.
 * PUT /api/turnos/:id/auditar-produccion
 */
export const auditarProduccionSupervisor = async (
  idTurno,
  datosAuditoria,
  claveSupervisor = ''
) => {
  const respuesta = await fetch(`${URL_BASE_API}/${idTurno}/auditar-produccion`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      ...(claveSupervisor ? { 'x-clave-supervisor': claveSupervisor } : {})
    },
    body: JSON.stringify(datosAuditoria)
  });
  return procesarRespuesta(respuesta);
};

/**
 * Guarda o actualiza el Control de Armaduras Sin Anillar (100% flexible y sin bloqueos en cascada)
 * para un turno específico desde el Panel del Supervisor.
 */
export const guardarControlSinAnillar = async (
  idTurno,
  datosControl,
  claveSupervisor = ''
) => {
  const respuesta = await fetch(`${URL_BASE_API}/supervisor/${idTurno}/control-sin-anillar`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      ...(claveSupervisor ? { 'x-clave-supervisor': claveSupervisor } : {})
    },
    body: JSON.stringify(datosControl)
  });
  return procesarRespuesta(respuesta);
};
