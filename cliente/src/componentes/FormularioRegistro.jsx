import React, { useState, useEffect, useCallback } from 'react';
import {
  Users,
  UserCheck,
  UserX,
  Check,
  Lock,
  Clock,
  Eye,
  Smartphone,
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck
} from 'lucide-react';
import {
  obtenerFechaLocalISO,
  formatearFechaLegible,
  calcularDuracionTurno,
  obtenerPuestosNormalizadosTurno,
  obtenerResumenEquipoTurno
} from '../utilidades/exportarExcel';

/**
 * Nómina cerrada fija de los 6 trabajadores autorizados en planta.
 */
export const NOMINA_TRABAJADORES = [
  'William',
  'Leonardo',
  'Antoni',
  'Yervin',
  'Antonio',
  'Wilkerman'
];

/**
 * Genera automáticamente la hora exacta del momento del envío en formato legible de 12 horas.
 */
export const obtenerHoraAutomatica = () => {
  const ahora = new Date();
  return ahora.toLocaleTimeString('es-VE', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
};

/**
 * Obtiene la fecha local actual en formato YYYY-MM-DD.
 */
export const obtenerFechaHoyISO = () => obtenerFechaLocalISO(new Date());

/**
 * Determina el turno por defecto según la hora local del dispositivo (formato 24h):
 * - Desde las 13:00 (1:00 p. m.) hasta las 23:59 (11:59 p. m.): 'Segundo Turno'
 * - Desde las 00:00 (12:00 a. m.) hasta las 12:59 (12:59 p. m.): 'Primer Turno'
 */
export const obtenerTurnoPorDefectoSegunHora = () => {
  const horaActual = new Date().getHours();
  return horaActual >= 13 ? 'Segundo Turno' : 'Primer Turno';
};

/**
 * Componente modular Mobile-First para la operación simplificada en planta (sin lotes parciales):
 * - SIN TURNO ACTIVO: Muestra únicamente la tarjeta "Apertura de Turno y Personal"
 *   para registrar el tipo de turno y quién asistió a los 3 puestos (Máquina, Anillador, Estabilizador).
 * - CON TURNO ABIERTO EN CURSO: Oculta por completo la tarjeta de apertura y muestra
 *   únicamente el resumen del turno en curso (quiénes trabajan, hora de inicio, duración)
 *   y el botón "Cerrar Turno" (sin exigir conteos de lotes parciales ni contador de máquina).
 */
const FormularioRegistro = ({
  turnoActual,
  esDispositivoAutorizado = true,
  alReclamarControlDispositivo,
  alIniciarOActualizarTurno,
  alCerrarTurno,
  cargandoAccion
}) => {
  const turnoIniciado = Boolean(
    turnoActual && turnoActual._id && turnoActual.estado === 'En Progreso'
  );
  const enModoConsulta = turnoIniciado && !esDispositivoAutorizado;

  // Estados del formulario de apertura de turno
  const [tipoTurno, setTipoTurno] = useState(() => obtenerTurnoPorDefectoSegunHora());
  const [trabajadorMaquina, setTrabajadorMaquina] = useState('');
  const [trabajadorAnillador, setTrabajadorAnillador] = useState('');
  const [trabajadorEstabilizador, setTrabajadorEstabilizador] = useState('');
  const [esProduccionInterna, setEsProduccionInterna] = useState(false);

  // Estados de confirmación de cierre y validaciones
  const [confirmandoCierre, setConfirmandoCierre] = useState(false);
  const [errorFormulario, setErrorFormulario] = useState('');

  const sincronizarCamposConTurno = useCallback((turno) => {
    if (turno && turno.estado === 'En Progreso') {
      const { puestoMaquina, puestoAnillador, puestoEstabilizador } =
        obtenerPuestosNormalizadosTurno(turno);
      setTipoTurno(turno.tipoTurno || obtenerTurnoPorDefectoSegunHora());
      setTrabajadorMaquina(
        puestoMaquina.asistio && puestoMaquina.trabajador ? puestoMaquina.trabajador : ''
      );
      setTrabajadorAnillador(
        puestoAnillador.asistio && puestoAnillador.trabajador ? puestoAnillador.trabajador : ''
      );
      setTrabajadorEstabilizador(
        puestoEstabilizador.asistio && puestoEstabilizador.trabajador
          ? puestoEstabilizador.trabajador
          : ''
      );
      setEsProduccionInterna(Boolean(turno.esProduccionInterna));
    } else {
      setTipoTurno(obtenerTurnoPorDefectoSegunHora());
      setTrabajadorMaquina('');
      setTrabajadorAnillador('');
      setTrabajadorEstabilizador('');
      setEsProduccionInterna(false);
    }
  }, []);

  useEffect(() => {
    sincronizarCamposConTurno(turnoActual);
    setConfirmandoCierre(false);
    setErrorFormulario('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnoActual?._id, turnoActual?.estado, sincronizarCamposConTurno]);

  const trabajadoresPresentesLista = [
    trabajadorMaquina,
    trabajadorAnillador,
    trabajadorEstabilizador
  ]
    .map((t) => t.trim())
    .filter(Boolean);

  const hayAlMenosUnPresente = trabajadoresPresentesLista.length > 0;
  const puedeIniciarTurno = hayAlMenosUnPresente || esProduccionInterna;

  const construirPayloadTurno = () => {
    const maqLimpio = trabajadorMaquina.trim() || null;
    const aniLimpio = trabajadorAnillador.trim() || null;
    const estLimpio = trabajadorEstabilizador.trim() || null;

    return {
      tipoTurno,
      esProduccionInterna: Boolean(esProduccionInterna),
      puestoMaquina: {
        trabajador: maqLimpio,
        asistio: Boolean(maqLimpio),
        tarifa: 0.35
      },
      puestoAnillador: {
        trabajador: aniLimpio,
        asistio: Boolean(aniLimpio),
        tarifa: 0.30
      },
      puestoEstabilizador: {
        trabajador: estLimpio,
        asistio: Boolean(estLimpio),
        tarifa: 0.30
      },
      encargado: maqLimpio,
      operadores: [aniLimpio, estLimpio].filter(Boolean)
    };
  };

  const validarDatosTurno = () => {
    if (!tipoTurno || !['Primer Turno', 'Segundo Turno'].includes(tipoTurno)) {
      setErrorFormulario('Seleccione obligatoriamente Primer Turno o Segundo Turno.');
      return false;
    }

    if (trabajadoresPresentesLista.length === 0 && !esProduccionInterna) {
      setErrorFormulario(
        'Debe seleccionar al menos un trabajador presente en alguno de los 3 puestos, o activar la opción "Producción Interna / Sin Nómina (Supervisor)".'
      );
      return false;
    }

    for (const nombre of trabajadoresPresentesLista) {
      if (!NOMINA_TRABAJADORES.includes(nombre)) {
        setErrorFormulario(
          `El trabajador "${nombre}" no pertenece a la nómina autorizada de planta.`
        );
        return false;
      }
    }

    if (new Set(trabajadoresPresentesLista).size !== trabajadoresPresentesLista.length) {
      setErrorFormulario(
        'Una misma persona presente no puede ocupar dos puestos distintos simultáneamente.'
      );
      return false;
    }

    setErrorFormulario('');
    return true;
  };

  const opcionesParaMaquina = NOMINA_TRABAJADORES.filter(
    (persona) => persona !== trabajadorAnillador && persona !== trabajadorEstabilizador
  );
  const opcionesParaAnillador = NOMINA_TRABAJADORES.filter(
    (persona) => persona !== trabajadorMaquina && persona !== trabajadorEstabilizador
  );
  const opcionesParaEstabilizador = NOMINA_TRABAJADORES.filter(
    (persona) => persona !== trabajadorMaquina && persona !== trabajadorAnillador
  );

  const manejarIniciarTurno = async (evento) => {
    evento.preventDefault();
    if (turnoIniciado) {
      setErrorFormulario(
        'No se puede iniciar un nuevo turno: ya existe un turno activo en planta. Debe ser cerrado primero.'
      );
      return;
    }
    if (!validarDatosTurno()) return;
    await alIniciarOActualizarTurno(construirPayloadTurno());
  };

  const manejarCerrarTurno = async () => {
    if (!turnoIniciado || enModoConsulta || cargandoAccion) return;
    if (!confirmandoCierre) {
      setConfirmandoCierre(true);
      return;
    }
    const cerrado = await alCerrarTurno();
    if (cerrado) {
      setConfirmandoCierre(false);
    }
  };

  const puestosTurnoActual = obtenerPuestosNormalizadosTurno(turnoActual);
  const resumenEquipoActivo = obtenerResumenEquipoTurno(turnoActual);

  return (
    <div className="space-y-4 w-full max-w-xl mx-auto">
      {/* Mensaje de error de validación */}
      {errorFormulario && (
        <div className="bg-rose-50 border-l-4 border-rose-600 p-4 rounded-xl shadow-sm text-rose-800 text-sm sm:text-base font-semibold flex items-center justify-between gap-2">
          <span>{errorFormulario}</span>
          <button
            type="button"
            onClick={() => setErrorFormulario('')}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-rose-600 hover:text-rose-900 font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* =====================================================================
          ESTADO 1: SIN TURNO ABIERTO -> SOLO TARJETA DE APERTURA DE TURNO
          ESTADO 2: CON TURNO ABIERTO -> SOLO RESUMEN DEL TURNO + CERRAR TURNO
         ===================================================================== */}
      {!turnoIniciado ? (
        <section className="bg-white rounded-2xl shadow-lg border border-slate-200 overflow-hidden w-full">
          <div className="bg-slate-900 text-white px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Users className="w-5 h-5 text-amber-400 shrink-0" />
              <h2 className="font-bold text-base sm:text-lg tracking-tight">
                Apertura de Turno y Asistencia
              </h2>
            </div>
            <span className="text-[11px] font-extrabold uppercase tracking-wider bg-slate-800 text-amber-300 px-3 py-1 rounded-full border border-slate-700">
              Planta
            </span>
          </div>

          <form onSubmit={manejarIniciarTurno} className="p-4 sm:p-6 space-y-5">
            {/* Selector Obligatorio de Turno */}
            <div>
              <label className="block text-xs sm:text-sm font-extrabold uppercase tracking-wider text-slate-600 mb-2">
                Selector de Turno *
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {['Primer Turno', 'Segundo Turno'].map((opcion) => {
                  const activo = tipoTurno === opcion;
                  return (
                    <button
                      key={opcion}
                      type="button"
                      onClick={() => setTipoTurno(opcion)}
                      className={`min-h-[52px] py-3 px-4 rounded-xl font-extrabold text-base border-2 transition-all flex items-center justify-center gap-2 cursor-pointer ${
                        activo
                          ? 'bg-amber-500 border-amber-600 text-slate-950 shadow-md'
                          : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <span>{opcion}</span>
                      {activo && <Check className="w-5 h-5 stroke-[2.5]" />}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] sm:text-xs text-slate-500 font-medium mt-1.5">
                Seleccionado automáticamente según la hora actual (puede ajustarlo manualmente si
                es necesario)
              </p>
            </div>

            {/* 1. Puesto Máquina (Encargado) */}
            <div className="bg-amber-50/70 p-4 rounded-xl border border-amber-200">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="campo-puesto-maquina"
                  className="block text-xs sm:text-sm font-extrabold uppercase tracking-wider text-amber-900"
                >
                  1. Máquina
                </label>
                <span className="text-[11px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-md">
                  {trabajadorMaquina ? 'Asistió' : 'No vino / Falta'}
                </span>
              </div>
              <select
                id="campo-puesto-maquina"
                value={trabajadorMaquina}
                onChange={(e) => setTrabajadorMaquina(e.target.value)}
                className="w-full min-h-[50px] rounded-xl border-2 border-amber-300 bg-white px-4 py-3 text-base font-bold text-slate-900 focus:border-amber-600 focus:outline-none cursor-pointer"
              >
                <option value="">[-- No vino / Sin asignar --]</option>
                {opcionesParaMaquina.map((nombre) => (
                  <option key={nombre} value={nombre}>
                    {nombre}
                  </option>
                ))}
              </select>
            </div>

            {/* 2. Puesto Anillador y 3. Puesto Estabilizador */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="campo-puesto-anillador"
                    className="block text-xs sm:text-sm font-extrabold uppercase tracking-wider text-slate-700"
                  >
                    2. Anillador
                  </label>
                  <span className="text-[10px] font-bold text-slate-600 bg-slate-200/80 px-2 py-0.5 rounded">
                    {trabajadorAnillador ? 'Asistió' : 'Falta'}
                  </span>
                </div>
                <select
                  id="campo-puesto-anillador"
                  value={trabajadorAnillador}
                  onChange={(e) => setTrabajadorAnillador(e.target.value)}
                  className="w-full min-h-[48px] rounded-xl border-2 border-slate-300 bg-white px-3.5 py-2.5 text-base font-semibold text-slate-800 focus:border-amber-500 focus:outline-none cursor-pointer"
                >
                  <option value="">[-- No vino / Sin asignar --]</option>
                  {opcionesParaAnillador.map((nombre) => (
                    <option key={nombre} value={nombre}>
                      {nombre}
                    </option>
                  ))}
                </select>
              </div>

              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="campo-puesto-estabilizador"
                    className="block text-xs sm:text-sm font-extrabold uppercase tracking-wider text-slate-700"
                  >
                    3. Estabilizador
                  </label>
                  <span className="text-[10px] font-bold text-slate-600 bg-slate-200/80 px-2 py-0.5 rounded">
                    {trabajadorEstabilizador ? 'Asistió' : 'Falta'}
                  </span>
                </div>
                <select
                  id="campo-puesto-estabilizador"
                  value={trabajadorEstabilizador}
                  onChange={(e) => setTrabajadorEstabilizador(e.target.value)}
                  className="w-full min-h-[48px] rounded-xl border-2 border-slate-300 bg-white px-3.5 py-2.5 text-base font-semibold text-slate-800 focus:border-amber-500 focus:outline-none cursor-pointer"
                >
                  <option value="">[-- No vino / Sin asignar --]</option>
                  {opcionesParaEstabilizador.map((nombre) => (
                    <option key={nombre} value={nombre}>
                      {nombre}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Opción de Producción Interna / Sin Nómina (Supervisor) */}
            <label
              htmlFor="check-produccion-interna"
              className={`flex items-start gap-3 p-3.5 rounded-xl border-2 transition cursor-pointer select-none ${
                esProduccionInterna
                  ? 'bg-purple-50/90 border-purple-400 text-purple-950'
                  : 'bg-slate-50/80 border-slate-200 text-slate-700 hover:bg-slate-100/80'
              }`}
            >
              <input
                id="check-produccion-interna"
                type="checkbox"
                checked={esProduccionInterna}
                onChange={(e) => setEsProduccionInterna(e.target.checked)}
                className="mt-0.5 w-5 h-5 rounded accent-purple-600 cursor-pointer shrink-0"
              />
              <div className="text-xs sm:text-sm">
                <span className="font-extrabold block text-slate-900">
                  Producción Interna / Sin Nómina (Supervisor)
                </span>
                <span className="text-xs text-slate-600 font-medium block mt-0.5">
                  Permite abrir el turno sin asignar trabajadores. Registra la producción auditada
                  para estadísticas de planta con <strong>$0.00</strong> de nómina.
                </span>
              </div>
            </label>

            <p className="text-xs text-slate-500 font-medium">
              * Marque quién asistió en los 3 puestos (mínimo 1 trabajador o modo supervisión sin
              nómina). Al finalizar la jornada solo deberá cerrar el turno; el conteo oficial lo
              cargará el Supervisor.
            </p>

            <button
              type="submit"
              disabled={cargandoAccion || !puedeIniciarTurno}
              className="w-full min-h-[54px] inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-base sm:text-lg shadow-md transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <UserCheck className="w-5 h-5 text-amber-400 shrink-0" />
              <span>Iniciar Turno de Producción</span>
            </button>
          </form>
        </section>
      ) : (
        /* TARJETA ÚNICA DE TURNO EN CURSO + CIERRE SIMPLIFICADO (SIN LOTES PARCIALES) */
        <section className="bg-white rounded-2xl shadow-lg border-2 border-emerald-500/80 overflow-hidden w-full">
          <div className="bg-slate-900 text-white px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Clock className="w-5 h-5 text-emerald-400 animate-pulse shrink-0" />
              <h2 className="font-bold text-base sm:text-lg tracking-tight">
                Turno en Curso en Planta
              </h2>
            </div>

            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold bg-emerald-500/20 text-emerald-300 px-3 py-1 rounded-full border border-emerald-500/30">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              En Progreso
            </span>
          </div>

          <div className="p-4 sm:p-6 space-y-5 bg-slate-50/60">
            {/* Banner de Hora de Inicio, Tipo de Turno y Duración */}
            <div className="bg-slate-900 text-white p-4 rounded-xl border-l-4 border-emerald-400 flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 block">
                  Hora de Inicio
                </span>
                <p className="text-2xl font-black text-white mt-0.5 flex items-center gap-2">
                  <Clock className="w-5 h-5 text-emerald-400 shrink-0" />
                  <span>{turnoActual.horaApertura || '--:--'}</span>
                </p>
              </div>
              <div className="text-left sm:text-right">
                <div className="flex flex-wrap sm:justify-end items-center gap-1.5">
                  <span className="text-sm font-black text-amber-400">
                    {turnoActual.tipoTurno}
                  </span>
                  {turnoActual.esProduccionInterna && (
                    <span className="text-[11px] font-extrabold bg-purple-500/25 text-purple-200 border border-purple-400/40 px-2 py-0.5 rounded-full">
                      Producción Interna ($0.00)
                    </span>
                  )}
                </div>
                <span className="text-xs text-slate-300 block mt-0.5">
                  {formatearFechaLegible(turnoActual.fecha)} · Duración:{' '}
                  <strong className="text-white">{calcularDuracionTurno(turnoActual)}</strong>
                </span>
              </div>
            </div>

            {/* Personal Trabajando en los 3 Puestos */}
            <div>
              <span className="block text-xs font-extrabold uppercase tracking-wider text-slate-500 mb-2">
                Personal Activo en este Turno
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div
                  className={`p-3 rounded-xl border ${
                    puestosTurnoActual.puestoMaquina.asistio &&
                    puestosTurnoActual.puestoMaquina.trabajador
                      ? 'bg-amber-50 border-amber-200'
                      : 'bg-slate-100 border-slate-200'
                  }`}
                >
                  <span className="text-[11px] font-extrabold uppercase text-slate-500 block">
                    1. Máquina
                  </span>
                  {puestosTurnoActual.puestoMaquina.asistio &&
                  puestosTurnoActual.puestoMaquina.trabajador ? (
                    <p className="text-sm sm:text-base font-black text-slate-900 mt-1 flex items-center gap-1.5">
                      <UserCheck className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>{puestosTurnoActual.puestoMaquina.trabajador}</span>
                    </p>
                  ) : (
                    <p className="text-xs font-bold text-rose-600 mt-1 flex items-center gap-1">
                      <UserX className="w-3.5 h-3.5 shrink-0" />
                      <span>Falta / No vino</span>
                    </p>
                  )}
                </div>

                <div
                  className={`p-3 rounded-xl border ${
                    puestosTurnoActual.puestoAnillador.asistio &&
                    puestosTurnoActual.puestoAnillador.trabajador
                      ? 'bg-sky-50 border-sky-200'
                      : 'bg-slate-100 border-slate-200'
                  }`}
                >
                  <span className="text-[11px] font-extrabold uppercase text-slate-500 block">
                    2. Anillador
                  </span>
                  {puestosTurnoActual.puestoAnillador.asistio &&
                  puestosTurnoActual.puestoAnillador.trabajador ? (
                    <p className="text-sm sm:text-base font-black text-slate-900 mt-1 flex items-center gap-1.5">
                      <UserCheck className="w-4 h-4 text-sky-600 shrink-0" />
                      <span>{puestosTurnoActual.puestoAnillador.trabajador}</span>
                    </p>
                  ) : (
                    <p className="text-xs font-bold text-slate-500 mt-1 flex items-center gap-1">
                      <UserX className="w-3.5 h-3.5 shrink-0" />
                      <span>Falta / Sin asignar</span>
                    </p>
                  )}
                </div>

                <div
                  className={`p-3 rounded-xl border ${
                    puestosTurnoActual.puestoEstabilizador.asistio &&
                    puestosTurnoActual.puestoEstabilizador.trabajador
                      ? 'bg-emerald-50 border-emerald-200'
                      : 'bg-slate-100 border-slate-200'
                  }`}
                >
                  <span className="text-[11px] font-extrabold uppercase text-slate-500 block">
                    3. Estabilizador
                  </span>
                  {puestosTurnoActual.puestoEstabilizador.asistio &&
                  puestosTurnoActual.puestoEstabilizador.trabajador ? (
                    <p className="text-sm sm:text-base font-black text-slate-900 mt-1 flex items-center gap-1.5">
                      <UserCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>{puestosTurnoActual.puestoEstabilizador.trabajador}</span>
                    </p>
                  ) : (
                    <p className="text-xs font-bold text-slate-500 mt-1 flex items-center gap-1">
                      <UserX className="w-3.5 h-3.5 shrink-0" />
                      <span>Falta / Sin asignar</span>
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Nota informativa del nuevo flujo centralizado */}
            <div className="bg-blue-50/80 border border-blue-200 rounded-xl p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-blue-950">
              <ClipboardCheck className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
              <p className="font-medium leading-relaxed">
                No es necesario registrar lotes parciales durante la jornada. Al terminar, presione{' '}
                <strong>Cerrar Turno</strong> para dejar la jornada lista para el conteo oficial del
                Supervisor.
              </p>
            </div>

            {/* Estado del dispositivo y acción de cierre */}
            {enModoConsulta ? (
              <div className="bg-amber-50 border-2 border-amber-300 rounded-xl p-4 space-y-3">
                <div className="flex items-start gap-2.5 text-amber-950 text-xs sm:text-sm font-semibold">
                  <Eye className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-extrabold">Modo Consulta (Solo Lectura)</p>
                    <p className="mt-0.5 text-amber-900 font-medium">
                      Este turno ({resumenEquipoActivo}) fue iniciado en otro dispositivo. Si
                      necesita cerrarlo desde aquí, reclame el control primero:
                    </p>
                  </div>
                </div>

                {alReclamarControlDispositivo && (
                  <button
                    type="button"
                    disabled={cargandoAccion}
                    onClick={alReclamarControlDispositivo}
                    className="w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-amber-300 font-extrabold text-sm transition cursor-pointer"
                  >
                    Reclamar control en este dispositivo
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3 pt-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 rounded-xl">
                  <Smartphone className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Dispositivo autorizado con control activo de este turno.</span>
                </div>

                {confirmandoCierre && (
                  <div className="bg-amber-50 border-2 border-amber-400 rounded-xl p-4 text-amber-950 space-y-2.5">
                    <div className="flex items-center gap-2 font-extrabold text-sm">
                      <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                      <span>¿Confirmar el cierre del {turnoActual.tipoTurno}?</span>
                    </div>
                    <p className="text-xs text-amber-900">
                      El turno se cerrará con la hora actual y quedará pendiente de conteo oficial y
                      liquidación en el Panel del Supervisor.
                    </p>
                    <button
                      type="button"
                      onClick={() => setConfirmandoCierre(false)}
                      className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-white border border-amber-300 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  disabled={cargandoAccion}
                  onClick={manejarCerrarTurno}
                  className={`w-full min-h-[54px] py-4 px-6 rounded-xl font-black text-base sm:text-lg shadow-lg transition-all flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-50 ${
                    confirmandoCierre
                      ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-rose-600/25'
                      : 'bg-amber-500 hover:bg-amber-400 active:bg-amber-600 text-slate-950 shadow-amber-500/25'
                  }`}
                >
                  <Lock className="w-5 h-5 shrink-0" />
                  <span>
                    {confirmandoCierre ? 'Confirmar Cierre de Turno' : 'Cerrar Turno'}
                  </span>
                </button>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
};

export default FormularioRegistro;
