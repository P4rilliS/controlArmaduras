const express = require('express');
const enrutador = express.Router();

const {
  obtenerTurnoActivo,
  iniciarTurno,
  actualizarDatosTurno,
  cerrarTurno,
  reclamarControlTurno,
  guardarYCerrarTurnoDirecto,
  autenticarSupervisor,
  auditarProduccionTurno,
  obtenerEstadisticasEHistorial,
  actualizarControlSinAnillar
} = require('../controladores/turnoControlador');

const { verificarSupervisor } = require('../middlewares/autenticacionSupervisor');

// ============================================================================
// RUTAS DE OPERACIÓN EN PLANTA (APERTURA Y CIERRE SIMPLIFICADOS, SIN LOTES)
// ============================================================================

// Consultar si existe un turno actualmente "En Progreso" (oculta liquidacion)
enrutador.get('/activo', obtenerTurnoActivo);

// Iniciar un nuevo turno de trabajo (guarda asistencia de los 3 puestos y tokenDispositivo)
enrutador.post('/', iniciarTurno);

// Consolidar y cerrar un turno operado en respaldo local
enrutador.post('/cerrar-completo', guardarYCerrarTurnoDirecto);

// Reclamar o transferir el control del turno activo a este dispositivo (Mecanismo de Relevo)
enrutador.put('/:id/reclamar-control', reclamarControlTurno);

// Actualizar datos del equipo o turno (solo permitido para el dispositivo con control activo)
enrutador.put('/:id/datos', actualizarDatosTurno);

// Cerrar el turno en planta sin exigir conteos de lotes parciales (queda listo para auditoría)
enrutador.put('/:id/cerrar', cerrarTurno);

// ============================================================================
// RUTAS EXCLUSIVAS DEL PANEL DE SUPERVISIÓN (PROTEGIDAS CON x-clave-supervisor)
// ============================================================================

// Validar clave de acceso del supervisor
enrutador.post('/supervisor/autenticar', autenticarSupervisor);

// Obtener métricas clave, liquidación confidencial e historial filtrable
enrutador.get('/supervisor/estadisticas', verificarSupervisor, obtenerEstadisticasEHistorial);

// Auditar y cargar el conteo oficial de producción y liquidar el turno
enrutador.put('/:id/auditar-produccion', verificarSupervisor, auditarProduccionTurno);

// Guardar o actualizar el Control Flexible de Armaduras Sin Anillar
enrutador.put(
  '/supervisor/:id/control-sin-anillar',
  verificarSupervisor,
  actualizarControlSinAnillar
);

module.exports = enrutador;
