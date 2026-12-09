import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  BarChart3,
  Download,
  Filter,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  Clock,
  RefreshCw,
  DollarSign,
  Layers,
  Save,
  RotateCcw,
  ClipboardEdit,
  AlertCircle,
  X
} from 'lucide-react';
import {
  obtenerDatosSupervisor,
  auditarProduccionSupervisor,
  guardarControlSinAnillar
} from '../servicios/apiTurnos';
import {
  exportarTurnosAExcelCSV,
  formatearFechaLegible,
  obtenerFechaLocalISO,
  calcularDuracionTurno,
  calcularLiquidacionTurnoCliente,
  formatearMonedaUSD,
  obtenerPuestosNormalizadosTurno,
  obtenerArmadurasProcesadasTurno,
  esTurnoAuditado
} from '../utilidades/exportarExcel';
import { obtenerFechaHoyISO } from './FormularioRegistro';
import ResumenTotalesFiltro from './ResumenTotalesFiltro';

/**
 * Calcula automáticamente el rango de fechas de la Semana de Corte vigente (Viernes a Jueves).
 */
const calcularRangoSemanaCorte = () => {
  const hoy = new Date();
  const diasDesdeViernes = (hoy.getDay() + 2) % 7;

  const viernesInicio = new Date(hoy);
  viernesInicio.setDate(hoy.getDate() - diasDesdeViernes);

  const juevesFin = new Date(viernesInicio);
  juevesFin.setDate(viernesInicio.getDate() + 6);

  return {
    fechaInicio: obtenerFechaLocalISO(viernesInicio),
    fechaFin: obtenerFechaLocalISO(juevesFin),
    etiqueta: 'Semana de Corte (Vie-Jue)'
  };
};

/**
 * Panel completo de Supervisión Centralizado:
 * - Comparativa Primer Turno vs. Segundo Turno alimentada 100% por conteos auditados del Supervisor
 * - Filtros reactivos con defecto "Semana de Corte (Vie-Jue)" y polling desacoplado
 * - Resumen Consolidado y Nómina por Trabajador
 * - Control Flexible de Armaduras Sin Anillar (sin bloqueos en cascada)
 * - Historial de Turnos con carga/edición directa del conteo oficial (Producción Máquina y Armaduras Realizadas)
 */
const PanelSupervisor = ({ claveSupervisor, turnosRespaldoLocal = [] }) => {
  // Inicialización pura y única al montar: Semana de Corte (Vie-Jue)
  const [rangoInicialCorte] = useState(() => calcularRangoSemanaCorte());

  const [fechaInicio, setFechaInicio] = useState(rangoInicialCorte.fechaInicio);
  const [fechaFin, setFechaFin] = useState(rangoInicialCorte.fechaFin);
  const [tipoTurno, setTipoTurno] = useState('Todos');
  const [estadoTurno, setEstadoTurno] = useState('Todos');
  const [filtroActivo, setFiltroActivo] = useState('semana_corte');
  const [cicloSeleccionado, setCicloSeleccionado] = useState(rangoInicialCorte.etiqueta);

  const [todosLosTurnos, setTodosLosTurnos] = useState([]);
  const [turnoExpandidoId, setTurnoExpandidoId] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [avisoModoLocal, setAvisoModoLocal] = useState(false);
  const [alertaAuditoriaGlobal, setAlertaAuditoriaGlobal] = useState('');

  // Estados del modal rápido "Cargar / Editar Conteo Oficial"
  const [turnoEditandoConteo, setTurnoEditandoConteo] = useState(null);
  const [inputMaquinaModal, setInputMaquinaModal] = useState('');
  const [inputProcesadasModal, setInputProcesadasModal] = useState('');
  const [inputObsModal, setInputObsModal] = useState('');
  const [errorModalConteo, setErrorModalConteo] = useState('');
  const [guardandoConteo, setGuardandoConteo] = useState(false);

  // Estados para el módulo flexible "Control de Armaduras Sin Anillar" (sin bloqueos en cascada)
  const [turnoControlId, setTurnoControlId] = useState('');
  const [recibidasSinAnillar, setRecibidasSinAnillar] = useState('0');
  const [producidasMaquinaControl, setProducidasMaquinaControl] = useState('0');
  const [dejadasSinAnillar, setDejadasSinAnillar] = useState('0');
  const [observacionControl, setObservacionControl] = useState('');
  const [guardandoControl, setGuardandoControl] = useState(false);
  const [mensajeControl, setMensajeControl] = useState('');
  const turnoControlInicializadoRef = useRef('');

  // Referencia mutable para el respaldo local (evita recrear callbacks en el polling)
  const respaldoLocalRef = useRef(turnosRespaldoLocal);
  useEffect(() => {
    respaldoLocalRef.current = turnosRespaldoLocal;
  }, [turnosRespaldoLocal]);

  const aplicarFiltroSemanaCorte = useCallback(() => {
    const rango = calcularRangoSemanaCorte();
    setFechaInicio(rango.fechaInicio);
    setFechaFin(rango.fechaFin);
    setFiltroActivo('semana_corte');
    setCicloSeleccionado(rango.etiqueta);
  }, []);

  // Carga únicamente el arreglo crudo de turnos sin tocar jamás los filtros activos
  const cargarEstadisticas = useCallback(
    async (silencioso = false) => {
      if (!silencioso) {
        setCargando(true);
      }
      try {
        const respuesta = await obtenerDatosSupervisor(claveSupervisor, {});
        setTodosLosTurnos(respuesta.turnos || []);
        setAvisoModoLocal(false);
      } catch {
        setTodosLosTurnos(respaldoLocalRef.current || []);
        setAvisoModoLocal(true);
      } finally {
        if (!silencioso) {
          setCargando(false);
        }
      }
    },
    [claveSupervisor]
  );

  // Polling desacoplado cada 5s: nunca pisa fechaInicio, fechaFin ni filtroActivo
  useEffect(() => {
    cargarEstadisticas(false);

    const intervaloRefresco = setInterval(() => {
      cargarEstadisticas(true);
    }, 5000);

    return () => clearInterval(intervaloRefresco);
  }, [cargarEstadisticas]);

  // Turnos filtrados reactivamente
  const turnosFiltrados = useMemo(() => {
    return todosLosTurnos.filter((t) => {
      if (tipoTurno !== 'Todos' && t.tipoTurno !== tipoTurno) return false;
      if (estadoTurno === 'Auditado' && !esTurnoAuditado(t)) return false;
      if (estadoTurno === 'Pendiente' && esTurnoAuditado(t)) return false;
      if (
        (estadoTurno === 'Cerrado' || estadoTurno === 'En Progreso') &&
        t.estado !== estadoTurno
      ) {
        return false;
      }
      const fechaClave = obtenerFechaLocalISO(t.fecha);
      if (fechaInicio && fechaClave < fechaInicio) return false;
      if (fechaFin && fechaClave > fechaFin) return false;
      return true;
    });
  }, [todosLosTurnos, fechaInicio, fechaFin, tipoTurno, estadoTurno]);

  // Comparativa Primer Turno vs. Segundo Turno alimentada 100% por cifras auditadas del Supervisor
  const comparativaTurnos = useMemo(() => {
    const acumulador = {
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

    turnosFiltrados.forEach((t) => {
      const grupo =
        t.tipoTurno === 'Primer Turno'
          ? acumulador.primerTurno
          : acumulador.segundoTurno;

      grupo.cantidadTurnos += 1;

      if (!esTurnoAuditado(t)) return;

      const maq = Math.max(0, Number(t.contadorMaquina) || 0);
      const proc = obtenerArmadurasProcesadasTurno(t);
      const dif = maq - proc;
      const liq = calcularLiquidacionTurnoCliente(t);
      const nomina = Number(liq.totalNominaTurno) || 0;

      grupo.turnosAuditados += 1;
      grupo.totalEstabilizadas += proc;
      grupo.totalMaquina += maq;
      grupo.diferencia += dif;
      grupo.totalNomina = Number((grupo.totalNomina + nomina).toFixed(2));
    });

    if (acumulador.primerTurno.totalMaquina > 0) {
      acumulador.primerTurno.rendimiento = Number(
        (
          (acumulador.primerTurno.totalEstabilizadas /
            acumulador.primerTurno.totalMaquina) *
          100
        ).toFixed(1)
      );
    }

    if (acumulador.segundoTurno.totalMaquina > 0) {
      acumulador.segundoTurno.rendimiento = Number(
        (
          (acumulador.segundoTurno.totalEstabilizadas /
            acumulador.segundoTurno.totalMaquina) *
          100
        ).toFixed(1)
      );
    }

    return acumulador;
  }, [turnosFiltrados]);

  const aplicarFiltroHoy = () => {
    const hoy = obtenerFechaHoyISO();
    setFechaInicio(hoy);
    setFechaFin(hoy);
    setFiltroActivo('hoy');
    setCicloSeleccionado('Hoy');
  };

  const limpiarFiltros = () => {
    setFechaInicio('');
    setFechaFin('');
    setTipoTurno('Todos');
    setEstadoTurno('Todos');
    setFiltroActivo('todos');
    setCicloSeleccionado('Todos los registros');
  };

  const toggleDetalleTurno = (idTurno) => {
    setTurnoExpandidoId((actual) => (actual === idTurno ? null : idTurno));
  };

  // =========================================================================
  // MODAL DE CARGA / EDICIÓN DE CONTEO OFICIAL DEL SUPERVISOR
  // =========================================================================
  const abrirModalConteo = (turno, evento) => {
    if (evento) evento.stopPropagation();
    const auditado = esTurnoAuditado(turno);
    setTurnoEditandoConteo(turno);
    setInputMaquinaModal(auditado ? String(Number(turno.contadorMaquina) || 0) : '');
    setInputProcesadasModal(auditado ? String(obtenerArmadurasProcesadasTurno(turno)) : '');
    setInputObsModal(turno.observacionesSupervisor || '');
    setErrorModalConteo('');
  };

  const cerrarModalConteo = () => {
    if (guardandoConteo) return;
    setTurnoEditandoConteo(null);
    setErrorModalConteo('');
  };

  // Previsualización en vivo de liquidación dentro del modal
  const previsualizacionModal = useMemo(() => {
    if (!turnoEditandoConteo) return null;
    const maq = Math.max(0, Math.round(Number(inputMaquinaModal) || 0));
    const proc = Math.max(0, Math.round(Number(inputProcesadasModal) || 0));
    const dif = maq - proc;
    const rend = maq > 0 ? ((proc / maq) * 100).toFixed(1) : '0.0';
    const liq = calcularLiquidacionTurnoCliente(turnoEditandoConteo, maq, proc);
    return { maq, proc, dif, rend, liq };
  }, [turnoEditandoConteo, inputMaquinaModal, inputProcesadasModal]);

  const manejarGuardarConteoOficial = async (evento) => {
    evento.preventDefault();
    if (!turnoEditandoConteo) return;

    const maqNum = Number(inputMaquinaModal);
    const procNum = Number(inputProcesadasModal);

    if (inputMaquinaModal === '' || !Number.isFinite(maqNum) || maqNum < 0) {
      setErrorModalConteo('Ingrese una cantidad válida (0 o mayor) para Producción Máquina.');
      return;
    }
    if (inputProcesadasModal === '' || !Number.isFinite(procNum) || procNum < 0) {
      setErrorModalConteo(
        'Ingrese una cantidad válida (0 o mayor) para Armaduras Realizadas / Estabilizadas.'
      );
      return;
    }

    setErrorModalConteo('');
    setGuardandoConteo(true);

    const payloadAuditoria = {
      contadorMaquina: Math.round(maqNum),
      armadurasProcesadas: Math.round(procNum),
      observacionesSupervisor: inputObsModal.trim()
    };

    try {
      const respuesta = await auditarProduccionSupervisor(
        turnoEditandoConteo._id,
        payloadAuditoria,
        claveSupervisor
      );
      if (respuesta?.turno) {
        setTodosLosTurnos((prev) =>
          prev.map((t) =>
            String(t._id) === String(turnoEditandoConteo._id) ? respuesta.turno : t
          )
        );
      }
      setAlertaAuditoriaGlobal(
        `Conteo oficial guardado y liquidado para ${formatearFechaLegible(
          turnoEditandoConteo.fecha
        )} (${turnoEditandoConteo.tipoTurno}).`
      );
      setTurnoEditandoConteo(null);
      setTimeout(() => setAlertaAuditoriaGlobal(''), 4500);
    } catch (error) {
      if (
        error.message.includes('Failed to fetch') ||
        error.message.includes('NetworkError') ||
        String(turnoEditandoConteo._id).startsWith('local-')
      ) {
        const actualizadoLocal = {
          ...turnoEditandoConteo,
          contadorMaquina: payloadAuditoria.contadorMaquina,
          armadurasProcesadas: payloadAuditoria.armadurasProcesadas,
          totalEstabilizadas: payloadAuditoria.armadurasProcesadas,
          diferencia:
            payloadAuditoria.contadorMaquina - payloadAuditoria.armadurasProcesadas,
          observacionesSupervisor: payloadAuditoria.observacionesSupervisor,
          auditadoPorSupervisor: true,
          fechaAuditoriaSupervisor: new Date().toISOString()
        };
        actualizadoLocal.liquidacion = calcularLiquidacionTurnoCliente(actualizadoLocal);
        setTodosLosTurnos((prev) =>
          prev.map((t) =>
            String(t._id) === String(turnoEditandoConteo._id) ? actualizadoLocal : t
          )
        );
        setAlertaAuditoriaGlobal('Conteo oficial guardado en memoria local (sin conexión).');
        setTurnoEditandoConteo(null);
        setTimeout(() => setAlertaAuditoriaGlobal(''), 4500);
      } else {
        setErrorModalConteo(error.message || 'No se pudo guardar el conteo oficial.');
      }
    } finally {
      setGuardandoConteo(false);
    }
  };

  // =========================================================================
  // CONTROL FLEXIBLE DE ARMADURAS SIN ANILLAR (SIN BLOQUEOS EN CASCADA)
  // =========================================================================
  const turnosOrdenados = useMemo(() => {
    return [...todosLosTurnos].sort(
      (a, b) =>
        new Date(b.fechaApertura || b.fecha || b.createdAt || 0) -
        new Date(a.fechaApertura || a.fecha || a.createdAt || 0)
    );
  }, [todosLosTurnos]);

  const calcularSugerenciasControl = useCallback(
    (idSeleccionado, lista = turnosOrdenados) => {
      const idx = lista.findIndex((t) => String(t._id) === String(idSeleccionado));
      if (idx === -1) {
        return { sugerenciaRecibidas: 0, sugerenciaMaquina: 0, turnoEncontrado: null };
      }
      const turnoActualSel = lista[idx];
      let sugerenciaRecibidas = 0;
      for (let i = idx + 1; i < lista.length; i += 1) {
        if (lista[i]?.controlSinAnillar?.registrado) {
          sugerenciaRecibidas = Number(lista[i].controlSinAnillar.dejadasSinAnillar) || 0;
          break;
        }
      }
      const sugerenciaMaquina = Number(turnoActualSel.contadorMaquina) || 0;
      return {
        sugerenciaRecibidas,
        sugerenciaMaquina,
        turnoEncontrado: turnoActualSel
      };
    },
    [turnosOrdenados]
  );

  const seleccionarTurnoParaControl = useCallback(
    (idNuevo, lista = turnosOrdenados) => {
      setTurnoControlId(idNuevo);
      turnoControlInicializadoRef.current = idNuevo;
      setMensajeControl('');
      const { sugerenciaRecibidas, sugerenciaMaquina, turnoEncontrado } =
        calcularSugerenciasControl(idNuevo, lista);

      if (turnoEncontrado?.controlSinAnillar?.registrado) {
        setRecibidasSinAnillar(
          String(Number(turnoEncontrado.controlSinAnillar.recibidasSinAnillar) || 0)
        );
        setProducidasMaquinaControl(
          String(Number(turnoEncontrado.controlSinAnillar.producidasMaquina) || 0)
        );
        setDejadasSinAnillar(
          String(Number(turnoEncontrado.controlSinAnillar.dejadasSinAnillar) || 0)
        );
        setObservacionControl(turnoEncontrado.controlSinAnillar.observacion || '');
      } else {
        setRecibidasSinAnillar(String(sugerenciaRecibidas));
        setProducidasMaquinaControl(String(sugerenciaMaquina));
        setDejadasSinAnillar('0');
        setObservacionControl('');
      }
    },
    [calcularSugerenciasControl, turnosOrdenados]
  );

  useEffect(() => {
    if (!turnoControlId && turnosOrdenados.length > 0) {
      seleccionarTurnoParaControl(turnosOrdenados[0]._id, turnosOrdenados);
    }
  }, [turnoControlId, turnosOrdenados, seleccionarTurnoParaControl]);

  const recibidasNumVivo = Number(recibidasSinAnillar) || 0;
  const producidasNumVivo = Number(producidasMaquinaControl) || 0;
  const dejadasNumVivo = Number(dejadasSinAnillar) || 0;
  const anilladasRealesVivo = recibidasNumVivo + producidasNumVivo - dejadasNumVivo;

  const {
    sugerenciaRecibidas: sugerenciaRecibidasActual,
    sugerenciaMaquina: sugerenciaMaquinaActual
  } = useMemo(
    () => calcularSugerenciasControl(turnoControlId, turnosOrdenados),
    [calcularSugerenciasControl, turnoControlId, turnosOrdenados]
  );

  const manejarGuardarControlSinAnillar = async (evento) => {
    evento.preventDefault();
    if (!turnoControlId) return;
    setGuardandoControl(true);
    setMensajeControl('');

    const payloadControl = {
      recibidasSinAnillar: Math.max(0, Math.round(recibidasNumVivo)),
      producidasMaquina: Math.max(0, Math.round(producidasNumVivo)),
      dejadasSinAnillar: Math.max(0, Math.round(dejadasNumVivo)),
      observacion: observacionControl.trim()
    };

    try {
      const respuesta = await guardarControlSinAnillar(
        turnoControlId,
        payloadControl,
        claveSupervisor
      );
      if (respuesta?.turno) {
        setTodosLosTurnos((prev) =>
          prev.map((t) => (String(t._id) === String(turnoControlId) ? respuesta.turno : t))
        );
      }
      setMensajeControl('Control Sin Anillar guardado correctamente (sin bloqueos en cascada).');
    } catch {
      setTodosLosTurnos((prev) =>
        prev.map((t) =>
          String(t._id) === String(turnoControlId)
            ? {
                ...t,
                controlSinAnillar: {
                  ...payloadControl,
                  anilladasReales: anilladasRealesVivo,
                  registrado: true,
                  actualizadoEn: new Date().toISOString()
                }
              }
            : t
        )
      );
      setMensajeControl('Control Sin Anillar actualizado en memoria local.');
    } finally {
      setGuardandoControl(false);
    }
  };

  const primerTurnoStats = comparativaTurnos.primerTurno;
  const segundoTurnoStats = comparativaTurnos.segundoTurno;

  return (
    <div className="space-y-5 w-full max-w-7xl mx-auto">
      {/* Encabezado de Supervisión y Exportación a Excel */}
      <div className="bg-slate-900 text-white p-4 sm:p-6 rounded-2xl shadow-lg border-l-8 border-amber-500 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <span className="text-xs font-extrabold uppercase tracking-widest text-amber-400">
            Auditoría y Liquidación Centralizada
          </span>
          <h2 className="text-xl sm:text-2xl font-black tracking-tight mt-0.5">
            Panel de Supervisión de Armaduras
          </h2>
          <p className="text-xs sm:text-sm text-slate-300 mt-1">
            Carga oficial de producción por turno, comparativa entre turnos y liquidación exacta de
            nómina semanal.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => cargarEstadisticas(false)}
            disabled={cargando}
            className="min-h-[48px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-sm sm:text-base border border-slate-700 transition cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 shrink-0 ${cargando ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>

          <button
            type="button"
            onClick={() => exportarTurnosAExcelCSV(turnosFiltrados, fechaInicio || 'consolidado')}
            className="min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-sm sm:text-base shadow-lg shadow-emerald-600/25 transition cursor-pointer"
          >
            <Download className="w-5 h-5 shrink-0" />
            <span>Exportar a Excel (CSV)</span>
          </button>
        </div>
      </div>

      {avisoModoLocal && (
        <div className="bg-amber-50 border-l-4 border-amber-500 p-4 rounded-xl text-amber-900 text-sm font-medium">
          Mostrando registros almacenados en el respaldo local del dispositivo (sin conexión activa
          a MongoDB).
        </div>
      )}

      {alertaAuditoriaGlobal && (
        <div className="bg-emerald-50 border-l-4 border-emerald-600 p-4 rounded-xl text-emerald-900 text-sm font-bold flex items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <span>{alertaAuditoriaGlobal}</span>
          </div>
          <button
            type="button"
            onClick={() => setAlertaAuditoriaGlobal('')}
            className="text-emerald-700 hover:text-emerald-950 font-black cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* =====================================================================
          1. COMPARATIVA ENTRE PRIMER TURNO Y SEGUNDO TURNO (CONTEO AUDITADO)
         ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
        {/* Tarjeta Primer Turno */}
        <div className="bg-white rounded-2xl shadow-md border border-slate-200 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4 mb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-600 flex items-center justify-center font-black shrink-0">
                1°
              </div>
              <div>
                <h3 className="font-extrabold text-base sm:text-lg text-slate-900">Primer Turno</h3>
                <p className="text-xs text-slate-500 font-semibold">
                  {primerTurnoStats.turnosAuditados} de {primerTurnoStats.cantidadTurnos} turnos
                  auditados
                </p>
              </div>
            </div>
            <span className="px-3 py-1 rounded-full bg-amber-100 text-amber-800 text-xs font-black">
              Eficiencia: {primerTurnoStats.rendimiento}%
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3 text-center">
            <div className="bg-slate-50 p-2.5 sm:p-3 rounded-xl">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">
                Realizadas
              </span>
              <span className="text-lg sm:text-xl font-black text-emerald-600">
                {primerTurnoStats.totalEstabilizadas.toLocaleString('es-ES')}
              </span>
            </div>
            <div className="bg-slate-50 p-2.5 sm:p-3 rounded-xl">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">Máquina</span>
              <span className="text-lg sm:text-xl font-black text-slate-800">
                {primerTurnoStats.totalMaquina.toLocaleString('es-ES')}
              </span>
            </div>
            <div className="bg-slate-50 p-2.5 sm:p-3 rounded-xl">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">
                Diferencia
              </span>
              <span className="text-lg sm:text-xl font-black text-amber-600">
                {primerTurnoStats.diferencia.toLocaleString('es-ES')}
              </span>
            </div>
            <div className="bg-emerald-50 p-2.5 sm:p-3 rounded-xl border border-emerald-200">
              <span className="text-[11px] font-bold uppercase text-emerald-700 block">
                Mano de Obra
              </span>
              <span className="text-lg sm:text-xl font-black text-emerald-700">
                {formatearMonedaUSD(primerTurnoStats.totalNomina)}
              </span>
            </div>
          </div>
        </div>

        {/* Tarjeta Segundo Turno */}
        <div className="bg-white rounded-2xl shadow-md border border-slate-200 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4 mb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-sky-500/15 text-sky-600 flex items-center justify-center font-black shrink-0">
                2°
              </div>
              <div>
                <h3 className="font-extrabold text-base sm:text-lg text-slate-900">
                  Segundo Turno
                </h3>
                <p className="text-xs text-slate-500 font-semibold">
                  {segundoTurnoStats.turnosAuditados} de {segundoTurnoStats.cantidadTurnos} turnos
                  auditados
                </p>
              </div>
            </div>
            <span className="px-3 py-1 rounded-full bg-sky-100 text-sky-800 text-xs font-black">
              Eficiencia: {segundoTurnoStats.rendimiento}%
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3 text-center">
            <div className="bg-slate-50 p-2.5 sm:p-3 rounded-xl">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">
                Realizadas
              </span>
              <span className="text-lg sm:text-xl font-black text-emerald-600">
                {segundoTurnoStats.totalEstabilizadas.toLocaleString('es-ES')}
              </span>
            </div>
            <div className="bg-slate-50 p-2.5 sm:p-3 rounded-xl">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">Máquina</span>
              <span className="text-lg sm:text-xl font-black text-slate-800">
                {segundoTurnoStats.totalMaquina.toLocaleString('es-ES')}
              </span>
            </div>
            <div className="bg-slate-50 p-2.5 sm:p-3 rounded-xl">
              <span className="text-[11px] font-bold uppercase text-slate-400 block">
                Diferencia
              </span>
              <span className="text-lg sm:text-xl font-black text-amber-600">
                {segundoTurnoStats.diferencia.toLocaleString('es-ES')}
              </span>
            </div>
            <div className="bg-emerald-50 p-2.5 sm:p-3 rounded-xl border border-emerald-200">
              <span className="text-[11px] font-bold uppercase text-emerald-700 block">
                Mano de Obra
              </span>
              <span className="text-lg sm:text-xl font-black text-emerald-700">
                {formatearMonedaUSD(segundoTurnoStats.totalNomina)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* =====================================================================
          2. BARRA DE FILTROS DEL HISTORIAL (POR FECHA, SEMANA DE CORTE, TURNO Y ESTADO)
         ===================================================================== */}
      <section className="bg-white rounded-2xl shadow-md border border-slate-200 p-4 sm:p-5 space-y-4 w-full">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-slate-800 font-extrabold text-sm uppercase tracking-wider">
            <Filter className="w-4 h-4 text-amber-500 shrink-0" />
            <span>Filtros de Auditoría y Ciclo de Pago</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={aplicarFiltroHoy}
              className={`min-h-[44px] px-3.5 py-2 rounded-xl font-bold text-xs sm:text-sm transition cursor-pointer ${
                filtroActivo === 'hoy'
                  ? 'bg-amber-500 text-slate-950 font-extrabold shadow-xs ring-2 ring-amber-600'
                  : 'bg-amber-100 hover:bg-amber-200 text-amber-900'
              }`}
            >
              Hoy
            </button>
            <button
              type="button"
              onClick={aplicarFiltroSemanaCorte}
              className={`min-h-[44px] px-3.5 py-2 rounded-xl font-extrabold text-xs sm:text-sm transition cursor-pointer ${
                filtroActivo === 'semana_corte'
                  ? 'bg-emerald-600 text-white shadow-xs ring-2 ring-emerald-700'
                  : 'bg-emerald-100 hover:bg-emerald-200 text-emerald-900'
              }`}
            >
              Semana de Corte (Vie-Jue)
            </button>
            <button
              type="button"
              onClick={limpiarFiltros}
              className={`min-h-[44px] px-3.5 py-2 rounded-xl font-bold text-xs sm:text-sm transition cursor-pointer ${
                filtroActivo === 'todos'
                  ? 'bg-slate-900 text-white font-extrabold shadow-xs ring-2 ring-slate-950'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
              }`}
            >
              Ver Todo
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div>
            <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
              Fecha Desde
            </label>
            <input
              type="date"
              value={fechaInicio}
              onChange={(e) => {
                setFechaInicio(e.target.value);
                setFiltroActivo('personalizado');
                setCicloSeleccionado('Rango personalizado');
              }}
              className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3.5 py-2.5 text-base font-semibold text-slate-800"
            />
          </div>

          <div>
            <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
              Fecha Hasta
            </label>
            <input
              type="date"
              value={fechaFin}
              onChange={(e) => {
                setFechaFin(e.target.value);
                setFiltroActivo('personalizado');
                setCicloSeleccionado('Rango personalizado');
              }}
              className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3.5 py-2.5 text-base font-semibold text-slate-800"
            />
          </div>

          <div>
            <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
              Tipo de Turno
            </label>
            <select
              value={tipoTurno}
              onChange={(e) => setTipoTurno(e.target.value)}
              className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3.5 py-2.5 text-base font-semibold text-slate-800 bg-white cursor-pointer"
            >
              <option value="Todos">Todos los Turnos</option>
              <option value="Primer Turno">Primer Turno</option>
              <option value="Segundo Turno">Segundo Turno</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
              Estado de Auditoría / Turno
            </label>
            <select
              value={estadoTurno}
              onChange={(e) => setEstadoTurno(e.target.value)}
              className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3.5 py-2.5 text-base font-semibold text-slate-800 bg-white cursor-pointer"
            >
              <option value="Todos">Todos los registros</option>
              <option value="Pendiente">Pendientes de conteo</option>
              <option value="Auditado">Auditados / Liquidados</option>
              <option value="Cerrado">Solo Cerrados</option>
              <option value="En Progreso">Solo En Progreso</option>
            </select>
          </div>
        </div>
      </section>

      {/* =====================================================================
          3. SUMATORIA Y RESUMEN CONSOLIDADO (TOTAL NÓMINA + RESUMEN POR TRABAJADOR)
         ===================================================================== */}
      <ResumenTotalesFiltro
        turnosFiltrados={turnosFiltrados}
        fechaInicio={fechaInicio}
        fechaFin={fechaFin}
        cicloSeleccionado={cicloSeleccionado}
      />

      {/* =====================================================================
          4. HISTORIAL DE TURNOS Y CARGA DE CONTEO OFICIAL DEL SUPERVISOR
         ===================================================================== */}
      <div className="w-full max-w-7xl mx-auto my-6">
        <section className="bg-white rounded-2xl shadow-md border border-slate-200 w-full overflow-hidden">
          <div className="bg-slate-900 text-white px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <BarChart3 className="w-5 h-5 text-amber-400 shrink-0" />
              <h3 className="font-bold text-base sm:text-lg">
                Historial de Turnos y Conteo Oficial de Supervisión
              </h3>
            </div>
            <span className="text-xs font-bold bg-slate-800 text-amber-300 px-3 py-1 rounded-full shrink-0">
              {turnosFiltrados.length} turnos
            </span>
          </div>

          {turnosFiltrados.length === 0 ? (
            <div className="p-10 sm:p-12 text-center text-slate-500">
              <p className="font-bold text-base text-slate-700">
                No se encontraron turnos con los filtros seleccionados.
              </p>
              <p className="text-sm mt-1">
                Ajuste el rango de fechas o presione &quot;Ver Todo&quot;.
              </p>
            </div>
          ) : (
            <>
              {/* VISTA EN TARJETAS PARA TABLETS Y MÓVILES (block xl:hidden) */}
              <div className="block xl:hidden p-3 sm:p-4 bg-slate-50/70 space-y-3.5 w-full">
                {turnosFiltrados.map((turno) => {
                  const expandido = turnoExpandidoId === turno._id;
                  const auditado = esTurnoAuditado(turno);
                  const cantMaquina = auditado ? Math.max(0, Number(turno.contadorMaquina) || 0) : 0;
                  const cantProcesadas = auditado ? obtenerArmadurasProcesadasTurno(turno) : 0;
                  const diferencia = auditado ? cantMaquina - cantProcesadas : 0;
                  const { puestoMaquina, puestoAnillador, puestoEstabilizador } =
                    obtenerPuestosNormalizadosTurno(turno);
                  const maqPresente = Boolean(
                    puestoMaquina.asistio && puestoMaquina.trabajador
                  );
                  const aniPresente = Boolean(
                    puestoAnillador.asistio && puestoAnillador.trabajador
                  );
                  const estPresente = Boolean(
                    puestoEstabilizador.asistio && puestoEstabilizador.trabajador
                  );
                  const liquidacion = auditado ? calcularLiquidacionTurnoCliente(turno) : null;

                  return (
                    <div
                      key={turno._id}
                      onClick={() => toggleDetalleTurno(turno._id)}
                      className={`bg-white rounded-2xl border shadow-xs hover:shadow-md transition-all p-4 cursor-pointer select-none w-full ${
                        auditado ? 'border-slate-200/90' : 'border-amber-300/90'
                      }`}
                    >
                      {/* Fila Superior: Fecha, Turno y Estado de Auditoría */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-black text-sm sm:text-base text-slate-900">
                            {formatearFechaLegible(turno.fecha)}
                          </span>
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-lg text-xs font-extrabold ${
                              turno.tipoTurno === 'Primer Turno'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-sky-100 text-sky-900'
                            }`}
                          >
                            {turno.tipoTurno}
                          </span>
                          {turno.esProduccionInterna && (
                            <span className="inline-block px-2.5 py-0.5 rounded-lg text-xs font-extrabold bg-purple-100 text-purple-900 border border-purple-200">
                              Producción Interna ($0.00)
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {auditado ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-200">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              Auditado / Liquidado
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-extrabold bg-amber-100 text-amber-900 border border-amber-300">
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              Pendiente de conteo
                            </span>
                          )}
                          {expandido ? (
                            <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                          )}
                        </div>
                      </div>

                      {/* Fila de Puestos y Horario */}
                      <div className="mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0 flex-1 flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-lg border ${
                              maqPresente
                                ? 'bg-amber-50 text-amber-950 border-amber-200'
                                : 'bg-slate-100 text-slate-500 border-slate-200'
                            }`}
                          >
                            <span className="text-[10px] uppercase font-extrabold opacity-75">
                              Máquina:
                            </span>
                            <strong className={maqPresente ? 'text-slate-900' : 'text-rose-600'}>
                              {maqPresente ? puestoMaquina.trabajador : 'Falta'}
                            </strong>
                          </span>

                          <span
                            className={`inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-lg border ${
                              aniPresente
                                ? 'bg-sky-50 text-sky-950 border-sky-200'
                                : 'bg-slate-100 text-slate-500 border-slate-200'
                            }`}
                          >
                            <span className="text-[10px] uppercase font-extrabold opacity-75">
                              Anillador:
                            </span>
                            <strong className={aniPresente ? 'text-slate-900' : 'text-slate-500'}>
                              {aniPresente ? puestoAnillador.trabajador : 'Falta'}
                            </strong>
                          </span>

                          <span
                            className={`inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-lg border ${
                              estPresente
                                ? 'bg-emerald-50 text-emerald-950 border-emerald-200'
                                : 'bg-slate-100 text-slate-500 border-slate-200'
                            }`}
                          >
                            <span className="text-[10px] uppercase font-extrabold opacity-75">
                              Estabilizador:
                            </span>
                            <strong className={estPresente ? 'text-slate-900' : 'text-slate-500'}>
                              {estPresente ? puestoEstabilizador.trabajador : 'Falta'}
                            </strong>
                          </span>
                        </div>

                        <div className="bg-slate-900 text-white px-3 py-2 rounded-xl flex flex-wrap items-center gap-3 text-xs shrink-0">
                          <div>
                            <span className="text-[10px] font-bold uppercase text-slate-400 block">
                              Apertura
                            </span>
                            <span className="font-black text-emerald-400">
                              {turno.horaApertura || '--:--'}
                            </span>
                          </div>
                          <div className="h-6 w-px bg-slate-700 hidden sm:block" />
                          <div>
                            <span className="text-[10px] font-bold uppercase text-slate-400 block">
                              Cierre
                            </span>
                            <span className="font-black text-amber-400">
                              {turno.estado === 'Cerrado'
                                ? turno.horaCierre || '--:--'
                                : 'En curso'}
                            </span>
                          </div>
                          <div className="h-6 w-px bg-slate-700 hidden sm:block" />
                          <div>
                            <span className="text-[10px] font-bold uppercase text-slate-400 block">
                              Duración
                            </span>
                            <span className="font-black text-sky-300">
                              {calcularDuracionTurno(turno)}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Grid de Métricas Auditadas (3 columnas) */}
                      <div className="bg-slate-50 rounded-xl p-2.5 grid grid-cols-3 gap-2 text-center border border-slate-100 my-2.5">
                        <div>
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">
                            Producción Máquina
                          </span>
                          <span className="text-sm font-black text-slate-800">
                            {auditado ? cantMaquina.toLocaleString('es-ES') : '--'}
                          </span>
                        </div>

                        <div>
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">
                            Realizadas / Estab.
                          </span>
                          <span className="text-emerald-600 font-black text-sm">
                            {auditado ? cantProcesadas.toLocaleString('es-ES') : '--'}
                          </span>
                        </div>

                        <div>
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">
                            Diferencia
                          </span>
                          {auditado ? (
                            <span
                              className={`text-sm font-black ${
                                diferencia > 0
                                  ? 'text-amber-600'
                                  : diferencia < 0
                                  ? 'text-rose-600'
                                  : 'text-slate-600'
                              }`}
                            >
                              {diferencia > 0 ? `+${diferencia}` : diferencia}
                            </span>
                          ) : (
                            <span className="text-sm font-black text-slate-400">--</span>
                          )}
                        </div>
                      </div>

                      {/* Pie de Tarjeta: Monto Liquidado + Botón Cargar/Editar Conteo */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        {auditado && liquidacion ? (
                          <div className="inline-flex items-center gap-1.5 bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-1.5 rounded-xl text-xs sm:text-sm font-black">
                            <DollarSign className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span>
                              Nómina: {formatearMonedaUSD(liquidacion.totalNominaTurno)}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs font-bold text-amber-700">
                            Nómina: $0.00 (Sin auditar)
                          </span>
                        )}

                        <div className="flex items-center gap-2 ml-auto">
                          <button
                            type="button"
                            onClick={(e) => abrirModalConteo(turno, e)}
                            className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                              auditado
                                ? 'bg-slate-900 hover:bg-slate-800 text-amber-300'
                                : 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-xs'
                            }`}
                          >
                            <ClipboardEdit className="w-3.5 h-3.5 shrink-0" />
                            <span>{auditado ? 'Editar Conteo' : 'Cargar Conteo'}</span>
                          </button>
                        </div>
                      </div>

                      {/* Detalle Expandido de Liquidación */}
                      {expandido && (
                        <div className="mt-3.5 pt-3.5 border-t border-slate-200 space-y-3 w-full">
                          {auditado && liquidacion ? (
                            <div className="rounded-xl border border-emerald-400/80 w-full overflow-hidden">
                              <div className="bg-slate-900 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 text-xs w-full">
                                <div className="flex items-center gap-2 min-w-0">
                                  <DollarSign className="w-4 h-4 text-emerald-400 shrink-0" />
                                  <h4 className="font-extrabold text-xs sm:text-sm break-words">
                                    Desglose Individual de Liquidación ({turno.tipoTurno})
                                  </h4>
                                </div>
                                <span className="bg-emerald-500 text-slate-950 font-black px-2.5 py-1 rounded-full self-start sm:self-auto">
                                  Total: {formatearMonedaUSD(liquidacion.totalNominaTurno)}
                                </span>
                              </div>

                              {turno.esProduccionInterna ? (
                                <p className="p-3 text-xs font-bold text-purple-900 bg-purple-50">
                                  Turno de Producción Interna / Supervisor: genera $0.00 en nómina.
                                </p>
                              ) : (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full p-3 bg-emerald-50/30">
                                  {liquidacion.pagosPersonal.map((pago, idx) => (
                                    <div
                                      key={`${pago.nombre}-${idx}`}
                                      className="w-full min-w-0 flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-white shadow-xs gap-2"
                                    >
                                      <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <span className="font-black text-slate-900 text-sm break-words">
                                            {pago.nombre}
                                          </span>
                                          <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 shrink-0">
                                            {pago.rol}
                                          </span>
                                        </div>
                                        <span className="text-xs font-semibold text-slate-600 block mt-0.5">
                                          {pago.concepto}
                                        </span>
                                        <span className="text-[11px] text-slate-500 block">
                                          {pago.detalleBase}
                                        </span>
                                      </div>
                                      <span className="text-base font-black text-emerald-700 shrink-0">
                                        {formatearMonedaUSD(pago.montoPagar)}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="bg-amber-50 border border-amber-300 rounded-xl p-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold">
                                Este turno aún está pendiente de conteo oficial. Su nómina es $0.00
                                hasta guardar Producción Máquina y Armaduras Realizadas.
                              </span>
                              <button
                                type="button"
                                onClick={(e) => abrirModalConteo(turno, e)}
                                className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold cursor-pointer"
                              >
                                Cargar Conteo Ahora
                              </button>
                            </div>
                          )}

                          {turno.observacionesSupervisor && (
                            <p className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                              <strong>Observaciones del Supervisor:</strong>{' '}
                              {turno.observacionesSupervisor}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* VISTA EN TABLA LIMPIA PARA PANTALLAS GRANDES (hidden xl:block) */}
              <div className="hidden xl:block w-full overflow-hidden">
                <table className="w-full table-auto text-left border-collapse">
                  <thead className="bg-slate-100 text-slate-600 text-[11px] font-extrabold uppercase tracking-wider border-b border-slate-200">
                    <tr>
                      <th className="w-[15%] min-w-[145px] py-3.5 px-3 whitespace-nowrap">
                        Fecha y Turno
                      </th>
                      <th className="w-[15%] min-w-[155px] py-3.5 px-3 whitespace-nowrap">
                        Horario
                      </th>
                      <th className="w-[23%] min-w-[210px] py-3.5 px-3">
                        Puestos y Asistencia
                      </th>
                      <th className="w-[8%] py-3.5 px-2 text-center whitespace-nowrap">
                        Máquina
                      </th>
                      <th className="w-[9%] py-3.5 px-2 text-center whitespace-nowrap">
                        Realizadas
                      </th>
                      <th className="w-[7%] py-3.5 px-2 text-center whitespace-nowrap">
                        Diferencia
                      </th>
                      <th className="w-[23%] min-w-[230px] py-3.5 px-3 text-right whitespace-nowrap">
                        Auditoría, Liquidación y Acción
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {turnosFiltrados.map((turno) => {
                      const expandido = turnoExpandidoId === turno._id;
                      const auditado = esTurnoAuditado(turno);
                      const cantMaquina = auditado
                        ? Math.max(0, Number(turno.contadorMaquina) || 0)
                        : 0;
                      const cantProcesadas = auditado ? obtenerArmadurasProcesadasTurno(turno) : 0;
                      const diferencia = auditado ? cantMaquina - cantProcesadas : 0;
                      const { puestoMaquina, puestoAnillador, puestoEstabilizador } =
                        obtenerPuestosNormalizadosTurno(turno);
                      const maqPresente = Boolean(
                        puestoMaquina.asistio && puestoMaquina.trabajador
                      );
                      const aniPresente = Boolean(
                        puestoAnillador.asistio && puestoAnillador.trabajador
                      );
                      const estPresente = Boolean(
                        puestoEstabilizador.asistio && puestoEstabilizador.trabajador
                      );
                      const liquidacion = auditado ? calcularLiquidacionTurnoCliente(turno) : null;

                      return (
                        <React.Fragment key={turno._id}>
                          <tr
                            onClick={() => toggleDetalleTurno(turno._id)}
                            className={`cursor-pointer hover:bg-slate-50/90 transition-colors select-none ${
                              expandido ? 'bg-slate-50/90' : ''
                            }`}
                            title="Haz clic para ver/ocultar el desglose de liquidación"
                          >
                            {/* Columna 1: Fecha y Turno */}
                            <td className="w-[15%] min-w-[145px] py-3.5 px-3 align-middle whitespace-nowrap">
                              <div className="font-bold text-slate-900 whitespace-nowrap">
                                {formatearFechaLegible(turno.fecha)}
                              </div>
                              <div className="flex flex-col items-start gap-1 mt-1">
                                <span
                                  className={`inline-block px-2.5 py-0.5 rounded-lg text-xs font-extrabold whitespace-nowrap ${
                                    turno.tipoTurno === 'Primer Turno'
                                      ? 'bg-amber-100 text-amber-900'
                                      : 'bg-sky-100 text-sky-900'
                                  }`}
                                >
                                  {turno.tipoTurno}
                                </span>
                                {turno.esProduccionInterna && (
                                  <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-purple-100 text-purple-900 border border-purple-200 whitespace-nowrap">
                                    Prod. Interna ($0.00)
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Columna 2: Horario */}
                            <td className="w-[15%] min-w-[155px] py-3.5 px-3 align-middle text-xs font-semibold whitespace-nowrap">
                              <div className="text-slate-800 whitespace-nowrap">
                                <span className="text-emerald-700 font-bold">Inicio:</span>{' '}
                                {turno.horaApertura || '--:--'}
                              </div>
                              <div className="text-slate-800 mt-0.5 whitespace-nowrap">
                                <span className="text-amber-700 font-bold">Cierre:</span>{' '}
                                {turno.estado === 'Cerrado'
                                  ? turno.horaCierre || '--:--'
                                  : 'En curso'}
                              </div>
                              <div className="text-[11px] font-extrabold text-sky-700 mt-0.5 whitespace-nowrap">
                                Duración: {calcularDuracionTurno(turno)}
                              </div>
                            </td>

                            {/* Columna 3: Puestos y Asistencia (Alineación vertical estricta en 3 filas) */}
                            <td className="w-[23%] min-w-[210px] py-3.5 px-3 align-middle">
                              <div className="flex flex-col items-start gap-1.5">
                                <span
                                  className={`inline-flex items-center gap-1 text-xs font-bold px-2.5 py-0.5 rounded-md border whitespace-nowrap ${
                                    maqPresente
                                      ? 'bg-amber-50 text-amber-950 border-amber-200'
                                      : 'bg-slate-100 text-slate-500 border-slate-200'
                                  }`}
                                >
                                  <span className="text-[10px] uppercase font-extrabold opacity-75">
                                    Máquina:
                                  </span>
                                  <strong
                                    className={maqPresente ? 'text-slate-900' : 'text-rose-600'}
                                  >
                                    {maqPresente ? puestoMaquina.trabajador : 'Falta'}
                                  </strong>
                                </span>

                                <span
                                  className={`inline-flex items-center gap-1 text-xs font-bold px-2.5 py-0.5 rounded-md border whitespace-nowrap ${
                                    aniPresente
                                      ? 'bg-sky-50 text-sky-950 border-sky-200'
                                      : 'bg-slate-100 text-slate-500 border-slate-200'
                                  }`}
                                >
                                  <span className="text-[10px] uppercase font-extrabold opacity-75">
                                    Anillador:
                                  </span>
                                  <strong
                                    className={aniPresente ? 'text-slate-900' : 'text-slate-500'}
                                  >
                                    {aniPresente ? puestoAnillador.trabajador : 'Falta'}
                                  </strong>
                                </span>

                                <span
                                  className={`inline-flex items-center gap-1 text-xs font-bold px-2.5 py-0.5 rounded-md border whitespace-nowrap ${
                                    estPresente
                                      ? 'bg-emerald-50 text-emerald-950 border-emerald-200'
                                      : 'bg-slate-100 text-slate-500 border-slate-200'
                                  }`}
                                >
                                  <span className="text-[10px] uppercase font-extrabold opacity-75">
                                    Estabilizador:
                                  </span>
                                  <strong
                                    className={estPresente ? 'text-slate-900' : 'text-slate-500'}
                                  >
                                    {estPresente ? puestoEstabilizador.trabajador : 'Falta'}
                                  </strong>
                                </span>
                              </div>
                            </td>

                            {/* Columnas Numéricas Oficiales Auditadas */}
                            <td className="w-[8%] py-3.5 px-2 align-middle text-center font-black text-slate-800 whitespace-nowrap">
                              {auditado ? cantMaquina.toLocaleString('es-ES') : '--'}
                            </td>
                            <td className="w-[9%] py-3.5 px-2 align-middle text-center font-black text-emerald-600 text-base whitespace-nowrap">
                              {auditado ? cantProcesadas.toLocaleString('es-ES') : '--'}
                            </td>
                            <td className="w-[7%] py-3.5 px-2 align-middle text-center font-black whitespace-nowrap">
                              {auditado ? (
                                <span
                                  className={
                                    diferencia > 0
                                      ? 'text-amber-600'
                                      : diferencia < 0
                                      ? 'text-rose-600'
                                      : 'text-slate-600'
                                  }
                                >
                                  {diferencia > 0 ? `+${diferencia}` : diferencia}
                                </span>
                              ) : (
                                <span className="text-slate-400">--</span>
                              )}
                            </td>

                            {/* Columna 7: Estado de Auditoría, Liquidación y Botón Cargar/Editar Conteo */}
                            <td className="w-[23%] min-w-[230px] py-3.5 px-3 align-middle text-right whitespace-nowrap">
                              <div className="flex flex-col items-end gap-1.5">
                                <div className="flex items-center justify-end gap-2 whitespace-nowrap">
                                  {auditado && liquidacion && (
                                    <span className="inline-block font-black text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-xl whitespace-nowrap">
                                      {formatearMonedaUSD(liquidacion.totalNominaTurno)}
                                    </span>
                                  )}
                                  {auditado ? (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-100 text-emerald-800 whitespace-nowrap">
                                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                      Auditado
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-100 text-amber-900 border border-amber-300 whitespace-nowrap">
                                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                      Pendiente de conteo
                                    </span>
                                  )}
                                  {expandido ? (
                                    <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
                                  ) : (
                                    <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                                  )}
                                </div>

                                <button
                                  type="button"
                                  onClick={(e) => abrirModalConteo(turno, e)}
                                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-extrabold transition cursor-pointer whitespace-nowrap ${
                                    auditado
                                      ? 'bg-slate-900 hover:bg-slate-800 text-amber-300'
                                      : 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-xs'
                                  }`}
                                >
                                  <ClipboardEdit className="w-3.5 h-3.5 shrink-0" />
                                  <span>{auditado ? 'Editar Conteo' : 'Cargar Conteo'}</span>
                                </button>
                              </div>
                            </td>
                          </tr>

                          {/* Fila expandible con desglose individual de liquidación */}
                          {expandido && (
                            <tr className="bg-slate-50/90">
                              <td colSpan="7" className="p-4 border-b-2 border-slate-300 w-full">
                                <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-inner space-y-3 w-full">
                                  {auditado && liquidacion ? (
                                    <div className="rounded-xl border-2 border-emerald-500/80 w-full overflow-hidden">
                                      <div className="bg-slate-900 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 text-xs w-full">
                                        <div className="flex items-center gap-2 min-w-0">
                                          <DollarSign className="w-4 h-4 text-emerald-400 shrink-0" />
                                          <h4 className="font-extrabold text-sm break-words">
                                            Desglose Individual de Liquidación Oficial (
                                            {turno.tipoTurno} - {formatearFechaLegible(turno.fecha)}
                                            )
                                          </h4>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-3 text-xs font-bold">
                                          <span className="text-slate-300">
                                            Tarifas: Máquina $0.35 | Estabilizado $0.30
                                          </span>
                                          <span className="bg-emerald-500 text-slate-950 font-black px-3 py-1 rounded-full">
                                            Total Nómina:{' '}
                                            {formatearMonedaUSD(liquidacion.totalNominaTurno)}
                                          </span>
                                        </div>
                                      </div>

                                      {turno.esProduccionInterna ? (
                                        <p className="p-4 text-sm font-bold text-purple-900 bg-purple-50">
                                          Turno registrado en modo Producción Interna / Supervisor:
                                          su producción cuenta para planta y genera $0.00 en nómina.
                                        </p>
                                      ) : (
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 w-full p-3 bg-emerald-50/30">
                                          {liquidacion.pagosPersonal.map((pago, idx) => (
                                            <div
                                              key={`${pago.nombre}-${idx}`}
                                              className="w-full min-w-0 flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-white shadow-xs gap-2"
                                            >
                                              <div className="min-w-0">
                                                <div className="flex flex-wrap items-center gap-2">
                                                  <span className="font-black text-slate-900 text-base break-words">
                                                    {pago.nombre}
                                                  </span>
                                                  <span className="text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 shrink-0">
                                                    {pago.rol}
                                                  </span>
                                                </div>
                                                <span className="text-xs font-bold text-slate-600 block mt-0.5">
                                                  Concepto: {pago.concepto}
                                                </span>
                                                <span className="text-[11px] text-slate-500 block">
                                                  {pago.detalleBase}
                                                </span>
                                              </div>
                                              <span className="text-lg font-black text-emerald-700 shrink-0">
                                                {formatearMonedaUSD(pago.montoPagar)}
                                              </span>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-sm text-amber-950">
                                      <div className="flex items-center gap-2 font-bold">
                                        <Clock className="w-5 h-5 text-amber-600 shrink-0" />
                                        <span>
                                          Turno pendiente de conteo oficial del supervisor. Ingrese
                                          Producción Máquina y Armaduras Realizadas para liquidar la
                                          nómina.
                                        </span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={(e) => abrirModalConteo(turno, e)}
                                        className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs cursor-pointer"
                                      >
                                        Cargar Conteo Oficial
                                      </button>
                                    </div>
                                  )}

                                  {turno.observacionesSupervisor && (
                                    <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
                                      <strong className="text-slate-900">
                                        Observaciones del Supervisor:
                                      </strong>{' '}
                                      {turno.observacionesSupervisor}
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      </div>

      {/* =====================================================================
          5. CONTROL FLEXIBLE DE ARMADURAS SIN ANILLAR (SIN BLOQUEOS EN CASCADA)
         ===================================================================== */}
      <section className="bg-white rounded-2xl shadow-md border border-slate-200 overflow-hidden w-full">
        <div className="bg-slate-900 text-white px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Layers className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <h3 className="font-bold text-base sm:text-lg">
                Control de Armaduras Sin Anillar (Flexibilidad Total)
              </h3>
              <p className="text-xs text-slate-300">
                Todos los valores son sugerencias 100% editables por el supervisor sin bloqueos en
                cascada.
              </p>
            </div>
          </div>

          <span className="text-xs font-extrabold bg-amber-500/20 text-amber-300 border border-amber-400/30 px-3 py-1 rounded-full">
            Fórmula: (Recibidas + Máquina) - Dejadas = Anilladas Reales
          </span>
        </div>

        <form onSubmit={manejarGuardarControlSinAnillar} className="p-4 sm:p-6 space-y-4">
          {turnosOrdenados.length === 0 ? (
            <p className="text-sm text-slate-500 italic">
              No hay turnos registrados aún para asociar el control de armaduras sin anillar.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
                <div className="lg:col-span-4">
                  <label className="block text-xs font-extrabold uppercase tracking-wider text-slate-600 mb-1.5">
                    Turno / Jornada a Auditar
                  </label>
                  <select
                    value={turnoControlId}
                    onChange={(e) => seleccionarTurnoParaControl(e.target.value, turnosOrdenados)}
                    className="w-full min-h-[48px] rounded-xl border-2 border-slate-300 px-3.5 py-2.5 text-sm sm:text-base font-bold text-slate-800 bg-slate-50 focus:border-amber-500 focus:outline-none cursor-pointer"
                  >
                    {turnosOrdenados.map((t) => (
                      <option key={t._id} value={t._id}>
                        {formatearFechaLegible(t.fecha)} — {t.tipoTurno} (Máq:{' '}
                        {Number(t.contadorMaquina) || 0} | Realizadas:{' '}
                        {obtenerArmadurasProcesadasTurno(t)}
                        {t.esProduccionInterna ? ' · Producción Interna / Sin Nómina' : ''})
                      </option>
                    ))}
                  </select>
                </div>

                {/* 1. Recibidas Sin Anillar */}
                <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label className="text-xs font-extrabold uppercase text-slate-700">
                      1. Recibidas Sin Anillar
                    </label>
                    <button
                      type="button"
                      onClick={() => setRecibidasSinAnillar(String(sugerenciaRecibidasActual))}
                      className="text-[11px] font-bold text-amber-700 hover:text-amber-900 inline-flex items-center gap-1 cursor-pointer"
                      title="Restaurar sugerencia del último saldo dejado"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Sugerido: {sugerenciaRecibidasActual}
                    </button>
                  </div>
                  <input
                    type="number"
                    inputMode="numeric"
                    value={recibidasSinAnillar}
                    onChange={(e) => setRecibidasSinAnillar(e.target.value)}
                    className="w-full min-h-[48px] rounded-xl border-2 border-slate-300 bg-white px-3.5 py-2 text-lg font-black text-slate-900 focus:border-amber-500 focus:outline-none"
                  />
                  <span className="text-[11px] text-slate-500 block mt-1">
                    100% editable (permite ajustar arrume físico o producción extra).
                  </span>
                </div>

                {/* 2. Producidas por Máquina */}
                <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label className="text-xs font-extrabold uppercase text-slate-700">
                      2. Producidas por Máquina
                    </label>
                    <button
                      type="button"
                      onClick={() => setProducidasMaquinaControl(String(sugerenciaMaquinaActual))}
                      className="text-[11px] font-bold text-sky-700 hover:text-sky-900 inline-flex items-center gap-1 cursor-pointer"
                      title="Usar contador de máquina del turno seleccionado"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Turno: {sugerenciaMaquinaActual}
                    </button>
                  </div>
                  <input
                    type="number"
                    inputMode="numeric"
                    value={producidasMaquinaControl}
                    onChange={(e) => setProducidasMaquinaControl(e.target.value)}
                    className="w-full min-h-[48px] rounded-xl border-2 border-slate-300 bg-white px-3.5 py-2 text-lg font-black text-slate-900 focus:border-amber-500 focus:outline-none"
                  />
                  <span className="text-[11px] text-slate-500 block mt-1">
                    100% editable (sugiere máquina del turno o ingreso manual).
                  </span>
                </div>

                {/* 3. Dejadas Sin Anillar */}
                <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label className="text-xs font-extrabold uppercase text-slate-700">
                      3. Dejadas Sin Anillar
                    </label>
                    <span className="text-[11px] font-bold text-slate-500">Saldo final</span>
                  </div>
                  <input
                    type="number"
                    inputMode="numeric"
                    value={dejadasSinAnillar}
                    onChange={(e) => setDejadasSinAnillar(e.target.value)}
                    className="w-full min-h-[48px] rounded-xl border-2 border-slate-300 bg-white px-3.5 py-2 text-lg font-black text-slate-900 focus:border-amber-500 focus:outline-none"
                  />
                  <span className="text-[11px] text-slate-500 block mt-1">
                    Saldo en piso que servirá de sugerencia al siguiente registro.
                  </span>
                </div>

                {/* 4. Resultado Dinámico en Vivo */}
                <div className="bg-emerald-50/90 p-3.5 rounded-xl border-2 border-emerald-400 flex flex-col justify-between">
                  <div>
                    <span className="text-xs font-extrabold uppercase text-emerald-800 block">
                      4. Anilladas Reales (En Vivo)
                    </span>
                    <p className="text-2xl sm:text-3xl font-black text-emerald-700 mt-1">
                      {anilladasRealesVivo.toLocaleString('es-ES')}
                    </p>
                  </div>
                  <span className="text-[11px] font-bold text-emerald-800 block mt-1">
                    ({recibidasNumVivo} + {producidasNumVivo}) - {dejadasNumVivo} ={' '}
                    <strong>{anilladasRealesVivo}</strong>
                  </span>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
                <input
                  type="text"
                  placeholder="Observación opcional (ej. ajuste de inventario sábado por el supervisor)..."
                  value={observacionControl}
                  onChange={(e) => setObservacionControl(e.target.value)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-800"
                />

                <button
                  type="submit"
                  disabled={guardandoControl || !turnoControlId}
                  className="min-h-[46px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-amber-300 font-extrabold text-sm shadow-sm transition cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <Save className="w-4 h-4 shrink-0" />
                  <span>{guardandoControl ? 'Guardando...' : 'Guardar Control Sin Anillar'}</span>
                </button>
              </div>

              {mensajeControl && (
                <div className="bg-emerald-50 border-l-4 border-emerald-500 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-bold text-emerald-900">
                  {mensajeControl}
                </div>
              )}
            </>
          )}
        </form>
      </section>

      {/* =====================================================================
          MODAL RÁPIDO: CARGAR / EDITAR CONTEO OFICIAL Y LIQUIDAR TURNO
         ===================================================================== */}
      {turnoEditandoConteo && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          onClick={cerrarModalConteo}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-xl overflow-hidden my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <ClipboardEdit className="w-5 h-5 text-amber-400 shrink-0" />
                <div className="min-w-0">
                  <h3 className="font-extrabold text-base sm:text-lg leading-tight truncate">
                    Cargar / Editar Conteo Oficial
                  </h3>
                  <p className="text-xs text-slate-300 truncate">
                    {formatearFechaLegible(turnoEditandoConteo.fecha)} ·{' '}
                    {turnoEditandoConteo.tipoTurno}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={cerrarModalConteo}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={manejarGuardarConteoOficial} className="p-5 space-y-4">
              {errorModalConteo && (
                <div className="bg-rose-50 border-l-4 border-rose-600 p-3 rounded-xl text-rose-800 text-xs sm:text-sm font-bold">
                  {errorModalConteo}
                </div>
              )}

              {/* Inputs Oficiales del Supervisor */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-amber-50/70 p-3.5 rounded-xl border border-amber-200">
                  <label
                    htmlFor="modal-contador-maquina"
                    className="block text-xs font-extrabold uppercase tracking-wider text-amber-900 mb-1.5"
                  >
                    1. Producción Máquina *
                  </label>
                  <input
                    id="modal-contador-maquina"
                    type="number"
                    inputMode="numeric"
                    min="0"
                    step="1"
                    placeholder="Ej. 240"
                    value={inputMaquinaModal}
                    onChange={(e) => setInputMaquinaModal(e.target.value)}
                    required
                    autoFocus
                    className="w-full min-h-[50px] rounded-xl border-2 border-amber-300 bg-white px-3.5 py-2.5 text-xl font-black text-slate-900 focus:border-amber-600 focus:outline-none"
                  />
                  <span className="text-[11px] font-semibold text-amber-800 block mt-1">
                    Base de pago Máquina ($0.35/ud)
                  </span>
                </div>

                <div className="bg-emerald-50/70 p-3.5 rounded-xl border border-emerald-200">
                  <label
                    htmlFor="modal-armaduras-procesadas"
                    className="block text-xs font-extrabold uppercase tracking-wider text-emerald-900 mb-1.5"
                  >
                    2. Armaduras Realizadas / Estab. *
                  </label>
                  <input
                    id="modal-armaduras-procesadas"
                    type="number"
                    inputMode="numeric"
                    min="0"
                    step="1"
                    placeholder="Ej. 235"
                    value={inputProcesadasModal}
                    onChange={(e) => setInputProcesadasModal(e.target.value)}
                    required
                    className="w-full min-h-[50px] rounded-xl border-2 border-emerald-300 bg-white px-3.5 py-2.5 text-xl font-black text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                  <span className="text-[11px] font-semibold text-emerald-800 block mt-1">
                    Base de pago Anillador / Estabilizador ($0.30/ud)
                  </span>
                </div>
              </div>

              {/* Observaciones del Supervisor */}
              <div>
                <label
                  htmlFor="modal-obs-supervisor"
                  className="block text-xs font-extrabold uppercase tracking-wider text-slate-600 mb-1"
                >
                  Observaciones del Supervisor (Opcional)
                </label>
                <input
                  id="modal-obs-supervisor"
                  type="text"
                  placeholder="Ej. Conteo físico verificado al cierre de jornada..."
                  value={inputObsModal}
                  onChange={(e) => setInputObsModal(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-800 focus:border-slate-500 focus:outline-none"
                />
              </div>

              {/* Previsualización en Vivo de Diferencia y Nómina del Turno */}
              {previsualizacionModal && (
                <div className="bg-slate-50 rounded-2xl border border-slate-200 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold border-b border-slate-200 pb-2">
                    <span className="text-slate-600">
                      Diferencia:{' '}
                      <strong
                        className={
                          previsualizacionModal.dif > 0
                            ? 'text-amber-600'
                            : previsualizacionModal.dif < 0
                            ? 'text-rose-600'
                            : 'text-emerald-700'
                        }
                      >
                        {previsualizacionModal.dif > 0
                          ? `+${previsualizacionModal.dif}`
                          : previsualizacionModal.dif}{' '}
                        uds.
                      </strong>{' '}
                      · Eficiencia: <strong>{previsualizacionModal.rend}%</strong>
                    </span>
                    <span className="text-emerald-800 bg-emerald-100 px-2.5 py-0.5 rounded-full font-black">
                      Nómina Turno:{' '}
                      {formatearMonedaUSD(previsualizacionModal.liq.totalNominaTurno)}
                    </span>
                  </div>

                  {turnoEditandoConteo.esProduccionInterna ? (
                    <p className="text-xs font-bold text-purple-800">
                      Producción Interna / Sin Nómina: genera $0.00 en pagos de personal.
                    </p>
                  ) : previsualizacionModal.liq.pagosPersonal.length === 0 ? (
                    <p className="text-xs text-slate-500 italic">
                      No hay trabajadores con asistencia confirmada en este turno ($0.00).
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {previsualizacionModal.liq.pagosPersonal.map((pago, idx) => (
                        <div
                          key={`${pago.nombre}-${idx}`}
                          className="flex items-center justify-between text-xs bg-white px-3 py-2 rounded-xl border border-slate-200"
                        >
                          <div className="min-w-0">
                            <span className="font-black text-slate-900">{pago.nombre}</span>{' '}
                            <span className="text-slate-500 font-semibold">({pago.puesto})</span>
                            <span className="block text-[11px] text-slate-500">
                              {pago.detalleBase}
                            </span>
                          </div>
                          <span className="font-black text-emerald-700 text-sm shrink-0">
                            {formatearMonedaUSD(pago.montoPagar)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Botones de Acción */}
              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={guardandoConteo}
                  onClick={cerrarModalConteo}
                  className="min-h-[48px] px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-sm transition cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={guardandoConteo}
                  className="min-h-[48px] inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-sm sm:text-base shadow-lg shadow-emerald-600/20 transition cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-4 h-4 shrink-0" />
                  <span>{guardandoConteo ? 'Guardando...' : 'Guardar y Liquidar'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default PanelSupervisor;
