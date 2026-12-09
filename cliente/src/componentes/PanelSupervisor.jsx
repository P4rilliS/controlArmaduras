import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  BarChart3,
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
  AlertCircle,
  Users,
  Calculator,
  Pencil
} from 'lucide-react';
import {
  obtenerDatosSupervisor,
  guardarControlSinAnillar
} from '../servicios/apiTurnos';
import {
  formatearFechaLegible,
  obtenerFechaLocalISO,
  calcularDuracionTurno,
  calcularLiquidacionTurnoCliente,
  formatearMonedaUSD,
  obtenerPuestosNormalizadosTurno,
  obtenerArmadurasProcesadasTurno,
  obtenerRecibidasSinAnillarTurno,
  obtenerDejadasSinAnillarTurno,
  esTurnoAuditado
} from '../utilidades/exportarExcel';
import {
  obtenerFechaHoyISO,
  obtenerTurnoPorDefectoSegunHora
} from './FormularioRegistro';
import ResumenTotalesFiltro from './ResumenTotalesFiltro';

/**
 * Detecta inteligentemente el turno actual por defecto para el formulario de Control Sin Anillar:
 * 1. Si existe un turno actualmente abierto (`estado === 'En Progreso'`), retorna su `tipoTurno`.
 * 2. Si no hay turno abierto, evalúa la hora local (>= 13h -> 'Segundo Turno', < 13h -> 'Primer Turno').
 */
export const obtenerTurnoActual = (turnoEnProgreso) => {
  if (
    turnoEnProgreso &&
    turnoEnProgreso.estado === 'En Progreso' &&
    (turnoEnProgreso.tipoTurno === 'Primer Turno' ||
      turnoEnProgreso.tipoTurno === 'Segundo Turno')
  ) {
    return turnoEnProgreso.tipoTurno;
  }
  return obtenerTurnoPorDefectoSegunHora();
};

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
 * Formatea una fecha corta ideal para pantallas móviles estrechas (ej. "11/11/26").
 */
const formatearFechaCortaMovil = (fechaStr) => {
  const iso = obtenerFechaLocalISO(fechaStr);
  if (!iso) return '-';
  const [anio, mes, dia] = iso.split('-');
  return `${dia}/${mes}/${anio.slice(2)}`;
};

/**
 * Panel de Supervisión estructurado en 3 pestañas exclusivas, optimizado Mobile-First
 * (interfaz compacta para teléfonos de 360px-430px manteniendo amplitud completa en PC):
 * 1. "Control de Armaduras Sin Anillar (Flexibilidad Total)" -> ÚNICA pestaña editable.
 * 2. "Historial de Turnos y Conteo Oficial de Supervisión" -> SOLO REPORTE.
 * 3. "Resumen por Trabajador (Nómina Acumulada a Transferir)" -> SOLO REPORTE.
 */
const PanelSupervisor = ({
  claveSupervisor,
  turnoActivo = null,
  turnosRespaldoLocal = []
}) => {
  // Pestaña activa (por defecto Pestaña 1)
  const [pestanaActiva, setPestanaActiva] = useState('control_sin_anillar');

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

  // =========================================================================
  // ESTADOS DE LA PESTAÑA 1 (ÚNICA PESTAÑA EDITABLE)
  // =========================================================================
  const [turnoControlId, setTurnoControlId] = useState('');
  const [fechaControlSeleccionada, setFechaControlSeleccionada] = useState('');
  const [tipoTurnoControlSeleccionado, setTipoTurnoControlSeleccionado] = useState(() =>
    obtenerTurnoActual(turnoActivo)
  );
  const [recibidasSinAnillar, setRecibidasSinAnillar] = useState('0');
  const [producidasMaquinaControl, setProducidasMaquinaControl] = useState('0');
  const [dejadasSinAnillar, setDejadasSinAnillar] = useState('0');
  const [armadurasRealizadasControl, setArmadurasRealizadasControl] = useState('0');
  const [ajusteManualRealizadas, setAjusteManualRealizadas] = useState(false);
  const [observacionControl, setObservacionControl] = useState('');
  const [guardandoControl, setGuardandoControl] = useState(false);
  const [mensajeControl, setMensajeControl] = useState('');
  const [errorControl, setErrorControl] = useState('');

  // Controla si el supervisor seleccionó manualmente otro registro/turno para evitar pisar su edición en curso
  const editandoRegistroManualRef = useRef(false);
  const ultimoTurnoActivoSincronizadoRef = useRef('');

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

  // Carga únicamente el arreglo crudo de turnos sin tocar jamás los filtros ni la edición en curso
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

  // Polling desacoplado cada 5s: nunca pisa fechaInicio, fechaFin, filtroActivo ni inputs de Pestaña 1
  useEffect(() => {
    cargarEstadisticas(false);

    const intervaloRefresco = setInterval(() => {
      cargarEstadisticas(true);
    }, 5000);

    return () => clearInterval(intervaloRefresco);
  }, [cargarEstadisticas]);

  // Turnos ordenados del más reciente al más antiguo
  const turnosOrdenados = useMemo(() => {
    return [...todosLosTurnos].sort(
      (a, b) =>
        new Date(b.fechaApertura || b.fecha || b.createdAt || 0) -
        new Date(a.fechaApertura || a.fecha || a.createdAt || 0)
    );
  }, [todosLosTurnos]);

  // Fechas únicas disponibles para el selector de Fecha de la Fila 1 (Pestaña 1)
  const fechasDisponiblesControl = useMemo(() => {
    const mapa = new Map();
    turnosOrdenados.forEach((t) => {
      const iso = obtenerFechaLocalISO(t.fecha);
      if (iso && !mapa.has(iso)) {
        mapa.set(iso, formatearFechaLegible(t.fecha));
      }
    });
    return Array.from(mapa.entries()).map(([iso, etiqueta]) => ({ iso, etiqueta }));
  }, [turnosOrdenados]);

  const cantidadPendientesGlobal = useMemo(
    () => todosLosTurnos.filter((t) => !esTurnoAuditado(t)).length,
    [todosLosTurnos]
  );

  // Turnos filtrados reactivamente (para Pestaña 2 y Pestaña 3)
  const turnosFiltrados = useMemo(() => {
    return turnosOrdenados.filter((t) => {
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
  }, [turnosOrdenados, fechaInicio, fechaFin, tipoTurno, estadoTurno]);

  // Comparativa Primer Turno vs. Segundo Turno (alimentada 100% por cifras guardadas en Pestaña 1)
  const comparativaTurnos = useMemo(() => {
    const acumulador = {
      primerTurno: {
        cantidadTurnos: 0,
        turnosAuditados: 0,
        totalEstabilizadas: 0,
        totalMaquina: 0,
        rendimiento: 0,
        totalNomina: 0
      },
      segundoTurno: {
        cantidadTurnos: 0,
        turnosAuditados: 0,
        totalEstabilizadas: 0,
        totalMaquina: 0,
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
      const liq = calcularLiquidacionTurnoCliente(t);
      const nomina = Number(liq.totalNominaTurno) || 0;

      grupo.turnosAuditados += 1;
      grupo.totalEstabilizadas += proc;
      grupo.totalMaquina += maq;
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

  // =========================================================================
  // LÓGICA DE SUGERENCIAS Y CÁLCULO EN VIVO DE LA PESTAÑA 1
  // =========================================================================
  const calcularSugerenciasControl = useCallback(
    (idSeleccionado, lista = turnosOrdenados) => {
      const idx = lista.findIndex((t) => String(t._id) === String(idSeleccionado));
      if (idx === -1) {
        return { sugerenciaRecibidas: 0, sugerenciaMaquina: 0, turnoEncontrado: null };
      }
      const turnoActualSel = lista[idx];
      let sugerenciaRecibidas = 0;
      for (let i = idx + 1; i < lista.length; i += 1) {
        if (esTurnoAuditado(lista[i]) || lista[i]?.controlSinAnillar?.registrado) {
          sugerenciaRecibidas = obtenerDejadasSinAnillarTurno(lista[i]);
          break;
        }
      }
      const sugerenciaMaquina = Math.max(0, Number(turnoActualSel.contadorMaquina) || 0);
      return {
        sugerenciaRecibidas,
        sugerenciaMaquina,
        turnoEncontrado: turnoActualSel
      };
    },
    [turnosOrdenados]
  );

  // Turno actualmente "En Progreso" (detectado desde backend o prop turnoActivo)
  const turnoEnProgresoActual = useMemo(() => {
    const activoEnLista = turnosOrdenados.find((t) => t.estado === 'En Progreso');
    if (activoEnLista) return activoEnLista;
    if (turnoActivo && turnoActivo.estado === 'En Progreso') return turnoActivo;
    return null;
  }, [turnosOrdenados, turnoActivo]);

  const seleccionarTurnoParaControl = useCallback(
    (idNuevo, lista = turnosOrdenados, esSeleccionManual = false) => {
      if (esSeleccionManual) {
        editandoRegistroManualRef.current = true;
      }
      setTurnoControlId(idNuevo);
      setMensajeControl('');
      setErrorControl('');
      setAjusteManualRealizadas(false);

      const { sugerenciaRecibidas, sugerenciaMaquina, turnoEncontrado } =
        calcularSugerenciasControl(idNuevo, lista);

      if (turnoEncontrado) {
        setFechaControlSeleccionada(obtenerFechaLocalISO(turnoEncontrado.fecha));
        setTipoTurnoControlSeleccionado(
          turnoEncontrado.tipoTurno || obtenerTurnoActual(turnoEnProgresoActual)
        );
      }

      if (
        turnoEncontrado &&
        (esTurnoAuditado(turnoEncontrado) || turnoEncontrado.controlSinAnillar?.registrado)
      ) {
        const rec = obtenerRecibidasSinAnillarTurno(turnoEncontrado);
        const maq = Math.max(0, Number(turnoEncontrado.contadorMaquina) || 0);
        const dej = obtenerDejadasSinAnillarTurno(turnoEncontrado);
        const real = obtenerArmadurasProcesadasTurno(turnoEncontrado);
        const formulaBase = Math.max(0, rec + maq - dej);

        setRecibidasSinAnillar(String(rec));
        setProducidasMaquinaControl(String(maq));
        setDejadasSinAnillar(String(dej));
        setArmadurasRealizadasControl(String(real));
        setAjusteManualRealizadas(real !== formulaBase);
        setObservacionControl(
          turnoEncontrado.observacionesSupervisor ||
            turnoEncontrado.controlSinAnillar?.observacion ||
            ''
        );
      } else {
        const formulaInicial = Math.max(0, sugerenciaRecibidas + sugerenciaMaquina);
        setRecibidasSinAnillar(String(sugerenciaRecibidas));
        setProducidasMaquinaControl(String(sugerenciaMaquina));
        setDejadasSinAnillar('0');
        setArmadurasRealizadasControl(String(formulaInicial));
        setObservacionControl('');
      }
    },
    [calcularSugerenciasControl, turnosOrdenados, turnoEnProgresoActual]
  );

  // Manejar cambio manual en selector de Fecha (Fila 1)
  const manejarCambioFechaControl = (nuevaFechaISO) => {
    editandoRegistroManualRef.current = true;
    setFechaControlSeleccionada(nuevaFechaISO);
    const coincidenciaExacta = turnosOrdenados.find(
      (t) =>
        obtenerFechaLocalISO(t.fecha) === nuevaFechaISO &&
        t.tipoTurno === tipoTurnoControlSeleccionado
    );
    const cualquieraEnFecha =
      coincidenciaExacta ||
      turnosOrdenados.find((t) => obtenerFechaLocalISO(t.fecha) === nuevaFechaISO);

    if (cualquieraEnFecha) {
      seleccionarTurnoParaControl(cualquieraEnFecha._id, turnosOrdenados, true);
    } else {
      setTurnoControlId('');
      setErrorControl('No existe un turno registrado para la fecha seleccionada.');
    }
  };

  // Manejar cambio manual en selector de Turno (Fila 1) — siempre habilitado para conteos atrasados
  const manejarCambioTipoTurnoControl = (nuevoTipo) => {
    editandoRegistroManualRef.current = true;
    setTipoTurnoControlSeleccionado(nuevoTipo);
    const coincidencia = turnosOrdenados.find(
      (t) =>
        obtenerFechaLocalISO(t.fecha) === fechaControlSeleccionada &&
        t.tipoTurno === nuevoTipo
    );
    if (coincidencia) {
      seleccionarTurnoParaControl(coincidencia._id, turnosOrdenados, true);
    } else {
      setTurnoControlId('');
      setMensajeControl('');
      setErrorControl(
        `No existe un "${nuevoTipo}" abierto para la fecha ${formatearFechaCortaMovil(
          fechaControlSeleccionada
        )}.`
      );
    }
  };

  // Sincronización inteligente por defecto con el turno actual (abierto en progreso o según hora local)
  // Respeta intacta cualquier selección manual o edición de un registro antiguo en curso
  useEffect(() => {
    if (editandoRegistroManualRef.current) return;

    const turnoPorDefecto = obtenerTurnoActual(turnoEnProgresoActual);

    // 1. Si aparece o cambia el turno activo "En Progreso" desde el backend, sincronizar automáticamente
    if (
      turnoEnProgresoActual &&
      turnoEnProgresoActual._id &&
      ultimoTurnoActivoSincronizadoRef.current !== String(turnoEnProgresoActual._id)
    ) {
      ultimoTurnoActivoSincronizadoRef.current = String(turnoEnProgresoActual._id);
      const existeEnLista = turnosOrdenados.some(
        (t) => String(t._id) === String(turnoEnProgresoActual._id)
      );
      if (existeEnLista) {
        seleccionarTurnoParaControl(turnoEnProgresoActual._id, turnosOrdenados, false);
        return;
      }
      setTipoTurnoControlSeleccionado(turnoPorDefecto);
    }

    // 2. Carga inicial cuando aún no hay turno seleccionado en el formulario
    if (!turnoControlId && !fechaControlSeleccionada) {
      setTipoTurnoControlSeleccionado(turnoPorDefecto);

      if (turnosOrdenados.length > 0) {
        const hoyISO = obtenerFechaHoyISO();
        const objetivo =
          turnoEnProgresoActual ||
          turnosOrdenados.find(
            (t) => obtenerFechaLocalISO(t.fecha) === hoyISO && t.tipoTurno === turnoPorDefecto
          ) ||
          turnosOrdenados.find((t) => !esTurnoAuditado(t) && t.tipoTurno === turnoPorDefecto) ||
          turnosOrdenados.find((t) => !esTurnoAuditado(t)) ||
          turnosOrdenados[0];

        if (objetivo && objetivo._id) {
          seleccionarTurnoParaControl(objetivo._id, turnosOrdenados, false);
        }
      }
    }
  }, [
    turnoEnProgresoActual,
    turnoControlId,
    fechaControlSeleccionada,
    turnosOrdenados,
    seleccionarTurnoParaControl
  ]);

  // Valores numéricos en vivo
  const recibidasNumVivo = Math.max(0, Math.round(Number(recibidasSinAnillar) || 0));
  const producidasNumVivo = Math.max(0, Math.round(Number(producidasMaquinaControl) || 0));
  const dejadasNumVivo = Math.max(0, Math.round(Number(dejadasSinAnillar) || 0));
  const formulaCalculadaVivo = recibidasNumVivo + producidasNumVivo - dejadasNumVivo;
  const formulaNoNegativaVivo = Math.max(0, formulaCalculadaVivo);

  const realizadasOficialesNum = ajusteManualRealizadas
    ? Math.max(0, Math.round(Number(armadurasRealizadasControl) || 0))
    : formulaNoNegativaVivo;

  const actualizarCampoBase = (campo, valor) => {
    const rec =
      campo === 'recibidas'
        ? Math.max(0, Math.round(Number(valor) || 0))
        : recibidasNumVivo;
    const maq =
      campo === 'maquina'
        ? Math.max(0, Math.round(Number(valor) || 0))
        : producidasNumVivo;
    const dej =
      campo === 'dejadas'
        ? Math.max(0, Math.round(Number(valor) || 0))
        : dejadasNumVivo;

    if (campo === 'recibidas') setRecibidasSinAnillar(valor);
    if (campo === 'maquina') setProducidasMaquinaControl(valor);
    if (campo === 'dejadas') setDejadasSinAnillar(valor);

    if (!ajusteManualRealizadas) {
      setArmadurasRealizadasControl(String(Math.max(0, rec + maq - dej)));
    }
  };

  const {
    sugerenciaRecibidas: sugerenciaRecibidasActual,
    turnoEncontrado: turnoSeleccionadoControl
  } = useMemo(
    () => calcularSugerenciasControl(turnoControlId, turnosOrdenados),
    [calcularSugerenciasControl, turnoControlId, turnosOrdenados]
  );

  const previsualizacionNominaPestana1 = useMemo(() => {
    if (!turnoSeleccionadoControl) return null;
    return calcularLiquidacionTurnoCliente(
      turnoSeleccionadoControl,
      producidasNumVivo,
      realizadasOficialesNum
    );
  }, [turnoSeleccionadoControl, producidasNumVivo, realizadasOficialesNum]);

  const manejarGuardarControlSinAnillar = async (evento) => {
    evento.preventDefault();
    if (!turnoControlId || !turnoSeleccionadoControl) return;

    if (formulaCalculadaVivo < 0 && !ajusteManualRealizadas) {
      setErrorControl(
        'La fórmula (Recibidas + Máquina) - Dejadas dio un resultado negativo. Verifique las cantidades o ajuste manualmente.'
      );
      return;
    }

    setGuardandoControl(true);
    setMensajeControl('');
    setErrorControl('');

    const payloadControl = {
      recibidasSinAnillar: recibidasNumVivo,
      producidasMaquina: producidasNumVivo,
      contadorMaquina: producidasNumVivo,
      dejadasSinAnillar: dejadasNumVivo,
      armadurasProcesadas: realizadasOficialesNum,
      observacionesSupervisor: observacionControl.trim(),
      observacion: observacionControl.trim()
    };

      // Al guardar, limpiar el formulario y sincronizar con obtenerTurnoActual(activoActualizado)
      const restablecerTrasGuardar = (listaBase, mensajeExito) => {
        editandoRegistroManualRef.current = false;
        const listaOrdenada = [...listaBase].sort(
          (a, b) =>
            new Date(b.fechaApertura || b.fecha || b.createdAt || 0) -
            new Date(a.fechaApertura || a.fecha || a.createdAt || 0)
        );
        const activoActualizado =
          listaOrdenada.find((t) => t.estado === 'En Progreso') || turnoEnProgresoActual;
        const turnoPorDefecto = obtenerTurnoActual(activoActualizado);
        const hoyISO = obtenerFechaHoyISO();

        const siguienteTurnoObjetivo =
          (activoActualizado &&
            String(activoActualizado._id) !== String(turnoControlId) &&
            activoActualizado) ||
          listaOrdenada.find(
            (t) =>
              obtenerFechaLocalISO(t.fecha) === hoyISO &&
              t.tipoTurno === turnoPorDefecto &&
              !esTurnoAuditado(t)
          ) ||
          listaOrdenada.find((t) => !esTurnoAuditado(t) && t.tipoTurno === turnoPorDefecto) ||
          activoActualizado;

        if (siguienteTurnoObjetivo && siguienteTurnoObjetivo._id) {
          seleccionarTurnoParaControl(siguienteTurnoObjetivo._id, listaOrdenada, false);
        } else {
          setAjusteManualRealizadas(false);
          setObservacionControl('');
          setTipoTurnoControlSeleccionado(turnoPorDefecto);
        }

        setMensajeControl(mensajeExito);
      };

      try {
        const respuesta = await guardarControlSinAnillar(
          turnoControlId,
          payloadControl,
          claveSupervisor
        );
        let listaActualizada = todosLosTurnos;
        if (respuesta?.turno) {
          listaActualizada = todosLosTurnos.map((t) =>
            String(t._id) === String(turnoControlId) ? respuesta.turno : t
          );
          setTodosLosTurnos(listaActualizada);
        }

        restablecerTrasGuardar(
          listaActualizada,
          `Conteo guardado y nómina liquidada (${formatearFechaCortaMovil(
            turnoSeleccionadoControl.fecha
          )} · ${turnoSeleccionadoControl.tipoTurno}).`
        );
      } catch (error) {
        if (
          error.message.includes('Failed to fetch') ||
          error.message.includes('NetworkError') ||
          String(turnoControlId).startsWith('local-')
        ) {
          const actualizadoLocal = {
            ...turnoSeleccionadoControl,
            recibidasSinAnillar: recibidasNumVivo,
            dejadasSinAnillar: dejadasNumVivo,
            contadorMaquina: producidasNumVivo,
            armadurasProcesadas: realizadasOficialesNum,
            totalEstabilizadas: realizadasOficialesNum,
            observacionesSupervisor: observacionControl.trim(),
            auditadoPorSupervisor: true,
            fechaAuditoriaSupervisor: new Date().toISOString(),
            controlSinAnillar: {
              recibidasSinAnillar: recibidasNumVivo,
              producidasMaquina: producidasNumVivo,
              dejadasSinAnillar: dejadasNumVivo,
              anilladasReales: realizadasOficialesNum,
              observacion: observacionControl.trim(),
              registrado: true,
              actualizadoEn: new Date().toISOString()
            }
          };
          actualizadoLocal.liquidacion = calcularLiquidacionTurnoCliente(actualizadoLocal);

          const listaActualizadaLocal = todosLosTurnos.map((t) =>
            String(t._id) === String(turnoControlId) ? actualizadoLocal : t
          );
          setTodosLosTurnos(listaActualizadaLocal);
          restablecerTrasGuardar(
            listaActualizadaLocal,
            'Conteo guardado y liquidado en respaldo local.'
          );
        } else {
          setErrorControl(error.message || 'No se pudo guardar el conteo oficial del turno.');
        }
      } finally {
        setGuardandoControl(false);
      }
  };

  const toggleDetalleTurno = (idTurno) => {
    setTurnoExpandidoId((actual) => (actual === idTurno ? null : idTurno));
  };

  const primerTurnoStats = comparativaTurnos.primerTurno;
  const segundoTurnoStats = comparativaTurnos.segundoTurno;

  const definicionPestanas = [
    {
      id: 'control_sin_anillar',
      tituloCorto: 'Sin Anillar',
      tituloCompleto: 'Control de Armaduras Sin Anillar (Flexibilidad Total)',
      subtitulo: 'Única vista editable · Carga de conteo y liquidación',
      icono: Layers,
      badge: cantidadPendientesGlobal > 0 ? `${cantidadPendientesGlobal}` : null
    },
    {
      id: 'historial_turnos',
      tituloCorto: 'Historial',
      tituloCompleto: 'Historial de Turnos y Conteo Oficial de Supervisión',
      subtitulo: 'Solo reporte · Comparativa y trazabilidad',
      icono: BarChart3,
      badge: `${turnosFiltrados.length}`
    },
    {
      id: 'resumen_nomina',
      tituloCorto: 'Nómina',
      tituloCompleto: 'Resumen por Trabajador (Nómina Acumulada a Transferir)',
      subtitulo: 'Solo reporte · Nómina oficial y exportación CSV',
      icono: Calculator,
      badge: null
    }
  ];

  // Barra de Filtros compacta en móvil (< 640px) y amplia en PC (sm:)
  const renderizarBarraFiltros = (incluirSelectoresDetalle = true) => (
    <section className="bg-white rounded-2xl shadow-md border border-slate-200 p-3 sm:p-5 space-y-2.5 sm:space-y-4 w-full">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-1.5 sm:gap-2 text-slate-800 font-extrabold text-xs sm:text-sm uppercase tracking-wider">
          <Filter className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-500 shrink-0" />
          <span>Filtros de Auditoría</span>
        </div>

        {/* Botones rápidos en 1 sola fila uniforme en móvil */}
        <div className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap sm:items-center sm:gap-2">
          <button
            type="button"
            onClick={aplicarFiltroHoy}
            className={`py-1.5 px-1.5 text-[11px] sm:min-h-[42px] sm:px-3.5 sm:py-2 sm:text-sm rounded-xl font-bold transition cursor-pointer text-center truncate ${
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
            className={`py-1.5 px-1.5 text-[11px] sm:min-h-[42px] sm:px-3.5 sm:py-2 sm:text-sm rounded-xl font-extrabold transition cursor-pointer text-center truncate ${
              filtroActivo === 'semana_corte'
                ? 'bg-emerald-600 text-white shadow-xs ring-2 ring-emerald-700'
                : 'bg-emerald-100 hover:bg-emerald-200 text-emerald-900'
            }`}
          >
            <span className="sm:hidden">Sem. Corte</span>
            <span className="hidden sm:inline">Semana de Corte (Vie-Jue)</span>
          </button>
          <button
            type="button"
            onClick={limpiarFiltros}
            className={`py-1.5 px-1.5 text-[11px] sm:min-h-[42px] sm:px-3.5 sm:py-2 sm:text-sm rounded-xl font-bold transition cursor-pointer text-center truncate ${
              filtroActivo === 'todos'
                ? 'bg-slate-900 text-white font-extrabold shadow-xs ring-2 ring-slate-950'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
            }`}
          >
            Ver Todo
          </button>
        </div>
      </div>

      {/* Fecha Desde y Fecha Hasta lado a lado en móvil (grid-cols-2 gap-2) */}
      <div
        className={`grid grid-cols-2 ${
          incluirSelectoresDetalle ? 'lg:grid-cols-4' : 'lg:grid-cols-2'
        } gap-2 sm:gap-4`}
      >
        <div>
          <label className="block text-[10px] sm:text-xs font-bold uppercase text-slate-500 mb-0.5 sm:mb-1">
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
            className="w-full h-9 sm:min-h-[46px] rounded-xl border border-slate-300 px-2 sm:px-3.5 text-xs sm:text-base font-semibold text-slate-800"
          />
        </div>

        <div>
          <label className="block text-[10px] sm:text-xs font-bold uppercase text-slate-500 mb-0.5 sm:mb-1">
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
            className="w-full h-9 sm:min-h-[46px] rounded-xl border border-slate-300 px-2 sm:px-3.5 text-xs sm:text-base font-semibold text-slate-800"
          />
        </div>

        {incluirSelectoresDetalle && (
          <>
            <div>
              <label className="block text-[10px] sm:text-xs font-bold uppercase text-slate-500 mb-0.5 sm:mb-1">
                Tipo de Turno
              </label>
              <select
                value={tipoTurno}
                onChange={(e) => setTipoTurno(e.target.value)}
                className="w-full h-9 sm:min-h-[46px] rounded-xl border border-slate-300 px-2 sm:px-3.5 text-xs sm:text-base font-semibold text-slate-800 bg-white cursor-pointer"
              >
                <option value="Todos">Todos los Turnos</option>
                <option value="Primer Turno">Primer Turno</option>
                <option value="Segundo Turno">Segundo Turno</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] sm:text-xs font-bold uppercase text-slate-500 mb-0.5 sm:mb-1">
                Estado
              </label>
              <select
                value={estadoTurno}
                onChange={(e) => setEstadoTurno(e.target.value)}
                className="w-full h-9 sm:min-h-[46px] rounded-xl border border-slate-300 px-2 sm:px-3.5 text-xs sm:text-base font-semibold text-slate-800 bg-white cursor-pointer"
              >
                <option value="Todos">Todos</option>
                <option value="Pendiente">Pendientes</option>
                <option value="Auditado">Auditados</option>
                <option value="Cerrado">Cerrados</option>
                <option value="En Progreso">En Progreso</option>
              </select>
            </div>
          </>
        )}
      </div>
    </section>
  );

  return (
    <div className="space-y-3 sm:space-y-5 w-full max-w-7xl mx-auto">
      {/* CABECERA PRINCIPAL (Compacta en móvil, amplia en PC) */}
      <div className="bg-slate-900 text-white p-3 sm:p-6 rounded-2xl shadow-lg border-l-4 sm:border-l-8 border-amber-500 flex items-center justify-between gap-2 sm:gap-4">
        <div className="min-w-0">
          <span className="hidden sm:inline-block text-xs font-extrabold uppercase tracking-widest text-amber-400">
            Auditoría y Liquidación Centralizada
          </span>
          <h2 className="text-base sm:text-2xl font-black tracking-tight sm:mt-0.5 truncate">
            Panel de Supervisión
          </h2>
          <p className="hidden sm:block text-sm text-slate-300 mt-1">
            Registre los conteos en la Pestaña 1 para alimentar automáticamente el Historial
            Oficial y la Nómina Semanal.
          </p>
        </div>

        <button
          type="button"
          onClick={() => cargarEstadisticas(false)}
          disabled={cargando}
          className="py-2 px-3 sm:min-h-[46px] sm:px-4 sm:py-2.5 inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs sm:text-sm border border-slate-700 transition cursor-pointer shrink-0"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 ${cargando ? 'animate-spin' : ''}`}
          />
          <span className="hidden sm:inline">Actualizar datos</span>
          <span className="sm:hidden">Refrescar</span>
        </button>
      </div>

      {/* 1. BARRA DE PESTAÑAS COMPACTA EN MÓVIL (1 sola línea delgada) Y AMPLIA EN PC */}
      <nav
        aria-label="Pestañas del Panel de Supervisión"
        className="bg-white rounded-2xl shadow-md border border-slate-200 p-1.5 sm:p-2 grid grid-cols-3 gap-1.5 sm:flex sm:gap-2 w-full"
      >
        {definicionPestanas.map((tab) => {
          const Icono = tab.icono;
          const activa = pestanaActiva === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setPestanaActiva(tab.id)}
              className={`sm:flex-1 py-2 px-2 text-xs sm:p-3.5 rounded-xl border-2 transition-all flex items-center justify-center sm:items-start sm:justify-start gap-1.5 sm:gap-3 cursor-pointer ${
                activa
                  ? 'bg-slate-900 border-amber-500 text-white shadow-md'
                  : 'bg-slate-50 border-transparent text-slate-700 hover:bg-slate-100 hover:border-slate-200'
              }`}
            >
              <div
                className={`p-1 sm:p-2 rounded-md sm:rounded-lg shrink-0 ${
                  activa
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-white text-slate-600 border border-slate-200'
                }`}
              >
                <Icono className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
              </div>

              <div className="min-w-0 sm:flex-1 text-left">
                <div className="flex items-center sm:items-start justify-between gap-1 sm:gap-2">
                  <span
                    className={`font-extrabold text-xs sm:text-sm leading-tight truncate sm:whitespace-normal ${
                      activa ? 'text-white' : 'text-slate-900'
                    }`}
                  >
                    <span className="sm:hidden">{tab.tituloCorto}</span>
                    <span className="hidden sm:inline">{tab.tituloCompleto}</span>
                  </span>

                  {tab.badge && (
                    <span
                      className={`text-[10px] font-black px-1.5 sm:px-2 py-0.5 rounded-full shrink-0 ${
                        tab.id === 'control_sin_anillar'
                          ? 'bg-amber-500 text-slate-950'
                          : activa
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </div>

                <span
                  className={`hidden sm:block text-[11px] font-medium mt-0.5 ${
                    activa ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {tab.subtitulo}
                </span>
              </div>
            </button>
          );
        })}
      </nav>

      {avisoModoLocal && (
        <div className="bg-amber-50 border-l-4 border-amber-500 p-2.5 sm:p-4 rounded-xl text-amber-900 text-xs sm:text-sm font-medium">
          Mostrando registros del respaldo local del dispositivo (sin conexión activa a MongoDB).
        </div>
      )}

      {/* =====================================================================
          PESTAÑA 1: CONTROL DE ARMADURAS SIN ANILLAR (FLEXIBILIDAD TOTAL)
          ÚNICA PESTAÑA EDITABLE — FORMULARIO ULTRA-COMPACTO EN MÓVIL
         ===================================================================== */}
      {pestanaActiva === 'control_sin_anillar' && (
        <div className="space-y-3 sm:space-y-5">
          <section className="bg-white rounded-2xl shadow-lg border-2 border-amber-400/80 overflow-hidden w-full">
            <div className="bg-slate-900 text-white px-3 sm:px-6 py-2.5 sm:py-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 sm:w-5 sm:h-5 text-amber-400 shrink-0" />
                <div>
                  <h3 className="font-bold text-sm sm:text-lg leading-tight">
                    <span className="sm:hidden">Control Sin Anillar</span>
                    <span className="hidden sm:inline">
                      Control de Armaduras Sin Anillar (Flexibilidad Total)
                    </span>
                  </h3>
                  <p className="hidden sm:block text-xs text-slate-300">
                    Única vista de carga y edición. Al guardar, actualiza el turno oficial y
                    recalcula automáticamente la nómina.
                  </p>
                </div>
              </div>

              {turnoSeleccionadoControl && (
                <span
                  className={`inline-flex items-center gap-1 text-[10px] sm:text-xs font-extrabold px-2.5 py-0.5 sm:py-1 rounded-full ${
                    esTurnoAuditado(turnoSeleccionadoControl)
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
                  }`}
                >
                  {esTurnoAuditado(turnoSeleccionadoControl) ? (
                    <>
                      <CheckCircle2 className="w-3 h-3" /> Auditado
                    </>
                  ) : (
                    <>
                      <AlertCircle className="w-3 h-3" /> Pendiente
                    </>
                  )}
                </span>
              )}
            </div>

            <form
              onSubmit={manejarGuardarControlSinAnillar}
              className="p-3 sm:p-6 space-y-2.5 sm:space-y-5"
            >
              {turnosOrdenados.length === 0 ? (
                <div className="p-6 text-center text-slate-500 text-xs sm:text-sm">
                  No hay turnos registrados todavía. Cuando se abra un turno en planta aparecerá
                  aquí para cargar su conteo oficial.
                </div>
              ) : (
                <>
                  {/* FILA 1: Fecha a la izquierda y Turno a la derecha (grid-cols-2 gap-2) */}
                  <div className="grid grid-cols-2 gap-2 sm:gap-4">
                    <div>
                      <label
                        htmlFor="selector-fecha-control"
                        className="block text-[10px] sm:text-xs font-extrabold uppercase tracking-wider text-slate-600 mb-0.5 sm:mb-1.5"
                      >
                        Fecha
                      </label>
                      <select
                        id="selector-fecha-control"
                        value={fechaControlSeleccionada}
                        onChange={(e) => manejarCambioFechaControl(e.target.value)}
                        className="w-full h-9 sm:min-h-[48px] rounded-xl border-2 border-slate-300 px-2 sm:px-3.5 text-xs sm:text-base font-bold text-slate-900 bg-slate-50 focus:border-amber-500 focus:outline-none cursor-pointer"
                      >
                        {fechasDisponiblesControl.map((f) => (
                          <option key={f.iso} value={f.iso}>
                            {f.etiqueta}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="selector-turno-tipo-control"
                        className="block text-[10px] sm:text-xs font-extrabold uppercase tracking-wider text-slate-600 mb-0.5 sm:mb-1.5"
                      >
                        Turno
                      </label>
                      <select
                        id="selector-turno-tipo-control"
                        value={tipoTurnoControlSeleccionado}
                        onChange={(e) => manejarCambioTipoTurnoControl(e.target.value)}
                        className="w-full h-9 sm:min-h-[48px] rounded-xl border-2 border-slate-300 px-2 sm:px-3.5 text-xs sm:text-base font-bold text-slate-900 bg-slate-50 focus:border-amber-500 focus:outline-none cursor-pointer"
                      >
                        <option value="Primer Turno">Primer Turno</option>
                        <option value="Segundo Turno">Segundo Turno</option>
                      </select>
                    </div>
                  </div>

                  {/* Cintillo compacto de asistencia del turno seleccionado */}
                  {turnoSeleccionadoControl &&
                    (() => {
                      const { puestoMaquina, puestoAnillador, puestoEstabilizador } =
                        obtenerPuestosNormalizadosTurno(turnoSeleccionadoControl);
                      const maqPres = Boolean(puestoMaquina.asistio && puestoMaquina.trabajador);
                      const aniPres = Boolean(puestoAnillador.asistio && puestoAnillador.trabajador);
                      const estPres = Boolean(
                        puestoEstabilizador.asistio && puestoEstabilizador.trabajador
                      );
                      return (
                        <div className="bg-slate-50 rounded-xl border border-slate-200 px-2.5 py-1.5 sm:p-3 flex flex-wrap items-center gap-1.5 text-[11px] sm:text-xs">
                          <span className="font-extrabold uppercase text-slate-500 hidden sm:inline">
                            Asistencia:
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border font-bold ${
                              maqPres
                                ? 'bg-amber-50 text-amber-950 border-amber-200'
                                : 'bg-slate-100 text-slate-500 border-slate-200'
                            }`}
                          >
                            Máq:{' '}
                            <strong className={maqPres ? 'text-slate-900' : 'text-rose-600'}>
                              {maqPres ? puestoMaquina.trabajador : 'Falta'}
                            </strong>
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border font-bold ${
                              aniPres
                                ? 'bg-sky-50 text-sky-950 border-sky-200'
                                : 'bg-slate-100 text-slate-500 border-slate-200'
                            }`}
                          >
                            Ani:{' '}
                            <strong>{aniPres ? puestoAnillador.trabajador : 'Falta'}</strong>
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border font-bold ${
                              estPres
                                ? 'bg-emerald-50 text-emerald-950 border-emerald-200'
                                : 'bg-slate-100 text-slate-500 border-slate-200'
                            }`}
                          >
                            Est:{' '}
                            <strong>{estPres ? puestoEstabilizador.trabajador : 'Falta'}</strong>
                          </span>
                          {turnoSeleccionadoControl.esProduccionInterna && (
                            <span className="px-2 py-0.5 rounded-md bg-purple-100 text-purple-900 border border-purple-200 font-extrabold">
                              Prod. Interna ($0.00)
                            </span>
                          )}
                        </div>
                      );
                    })()}

                  {/* FILA 2: Los 3 Inputs Numéricos en 3 columnas (grid-cols-3 gap-2) */}
                  <div className="grid grid-cols-3 gap-2 sm:gap-4">
                    {/* 1. Recibidas */}
                    <div className="bg-slate-50 p-2 sm:p-4 rounded-xl border border-slate-200">
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label
                          htmlFor="input-recibidas"
                          className="text-[11px] sm:text-xs font-extrabold uppercase text-slate-700 truncate"
                        >
                          <span className="sm:hidden">Recibidas</span>
                          <span className="hidden sm:inline">1. Recibidas Sin Anillar</span>
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            actualizarCampoBase('recibidas', String(sugerenciaRecibidasActual))
                          }
                          className="hidden sm:inline-flex text-[11px] font-bold text-amber-700 hover:text-amber-900 items-center gap-1 cursor-pointer shrink-0"
                          title="Usar saldo dejado del turno anterior"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Sug: {sugerenciaRecibidasActual}
                        </button>
                      </div>
                      <input
                        id="input-recibidas"
                        type="number"
                        inputMode="numeric"
                        min="0"
                        step="1"
                        value={recibidasSinAnillar}
                        onChange={(e) => actualizarCampoBase('recibidas', e.target.value)}
                        className="w-full h-9 sm:min-h-[50px] rounded-lg sm:rounded-xl border-2 border-slate-300 bg-white px-2 sm:px-3.5 text-sm sm:text-xl text-center sm:text-left font-bold sm:font-black text-slate-900 focus:border-amber-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          actualizarCampoBase('recibidas', String(sugerenciaRecibidasActual))
                        }
                        className="sm:hidden mt-1 w-full text-[10px] font-bold text-amber-700 text-center truncate cursor-pointer"
                      >
                        Sug: {sugerenciaRecibidasActual}
                      </button>
                      <span className="hidden sm:block text-[11px] text-slate-500 mt-1">
                        Sugerido del turno anterior (100% editable).
                      </span>
                    </div>

                    {/* 2. Máquina */}
                    <div className="bg-amber-50/60 p-2 sm:p-4 rounded-xl border border-amber-200">
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label
                          htmlFor="input-maquina"
                          className="text-[11px] sm:text-xs font-extrabold uppercase text-amber-900 truncate"
                        >
                          <span className="sm:hidden">Máquina</span>
                          <span className="hidden sm:inline">2. Producidas por Máquina</span>
                        </label>
                        <span className="hidden sm:inline text-[11px] font-bold text-amber-800">
                          $0.35/ud
                        </span>
                      </div>
                      <input
                        id="input-maquina"
                        type="number"
                        inputMode="numeric"
                        min="0"
                        step="1"
                        value={producidasMaquinaControl}
                        onChange={(e) => actualizarCampoBase('maquina', e.target.value)}
                        className="w-full h-9 sm:min-h-[50px] rounded-lg sm:rounded-xl border-2 border-amber-300 bg-white px-2 sm:px-3.5 text-sm sm:text-xl text-center sm:text-left font-bold sm:font-black text-slate-900 focus:border-amber-600 focus:outline-none"
                      />
                      <span className="sm:hidden block mt-1 text-[10px] font-bold text-amber-800 text-center">
                        $0.35/ud
                      </span>
                      <span className="hidden sm:block text-[11px] text-amber-800 mt-1">
                        Contador oficial de máquina del turno.
                      </span>
                    </div>

                    {/* 3. Dejadas */}
                    <div className="bg-slate-50 p-2 sm:p-4 rounded-xl border border-slate-200">
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label
                          htmlFor="input-dejadas"
                          className="text-[11px] sm:text-xs font-extrabold uppercase text-slate-700 truncate"
                        >
                          <span className="sm:hidden">Dejadas</span>
                          <span className="hidden sm:inline">3. Dejadas Sin Anillar</span>
                        </label>
                        <span className="hidden sm:inline text-[11px] font-bold text-slate-500">
                          Al cierre
                        </span>
                      </div>
                      <input
                        id="input-dejadas"
                        type="number"
                        inputMode="numeric"
                        min="0"
                        step="1"
                        value={dejadasSinAnillar}
                        onChange={(e) => actualizarCampoBase('dejadas', e.target.value)}
                        className="w-full h-9 sm:min-h-[50px] rounded-lg sm:rounded-xl border-2 border-slate-300 bg-white px-2 sm:px-3.5 text-sm sm:text-xl text-center sm:text-left font-bold sm:font-black text-slate-900 focus:border-amber-500 focus:outline-none"
                      />
                      <span className="sm:hidden block mt-1 text-[10px] font-semibold text-slate-500 text-center">
                        Saldo fin
                      </span>
                      <span className="hidden sm:block text-[11px] text-slate-500 mt-1">
                        Conteo físico al cierre (sugerencia al siguiente).
                      </span>
                    </div>
                  </div>

                  {/* FILA 3: Tira horizontal delgada con Resultado en vivo (editable si se ajusta) + Nómina */}
                  <div className="bg-emerald-50 border-2 border-emerald-400 rounded-xl py-1.5 px-3 sm:p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-extrabold text-emerald-900">Anilladas Reales:</span>
                      <input
                        id="input-realizadas"
                        type="number"
                        inputMode="numeric"
                        min="0"
                        step="1"
                        aria-label="Armaduras Realizadas Oficiales"
                        value={
                          ajusteManualRealizadas
                            ? armadurasRealizadasControl
                            : String(formulaNoNegativaVivo)
                        }
                        onChange={(e) => {
                          setAjusteManualRealizadas(true);
                          setArmadurasRealizadasControl(e.target.value);
                        }}
                        className="w-16 sm:w-24 h-7 sm:h-9 rounded-lg border border-emerald-400 bg-white px-1.5 text-center font-black text-sm sm:text-lg text-emerald-800 focus:border-emerald-600 focus:outline-none"
                      />
                      <span className="font-bold text-emerald-800">uds.</span>
                      {ajusteManualRealizadas && (
                        <button
                          type="button"
                          onClick={() => {
                            setAjusteManualRealizadas(false);
                            setArmadurasRealizadasControl(String(formulaNoNegativaVivo));
                          }}
                          className="text-[11px] font-bold text-emerald-700 underline inline-flex items-center gap-0.5 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Auto ({formulaNoNegativaVivo})
                        </button>
                      )}
                    </div>

                    {previsualizacionNominaPestana1 && (
                      <div className="flex items-center gap-1.5 ml-auto">
                        <span className="hidden sm:inline text-xs font-semibold text-emerald-800">
                          ({recibidasNumVivo} + {producidasNumVivo}) - {dejadasNumVivo} ·
                        </span>
                        <span className="bg-slate-900 text-emerald-400 font-black px-2.5 py-0.5 sm:py-1 rounded-lg text-xs sm:text-sm">
                          Nómina: {formatearMonedaUSD(previsualizacionNominaPestana1.totalNominaTurno)}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Previsualización detallada por trabajador (compacta en móvil, 3 cols en PC) */}
                  {previsualizacionNominaPestana1 &&
                    !turnoSeleccionadoControl?.esProduccionInterna &&
                    previsualizacionNominaPestana1.pagosPersonal.length > 0 && (
                      <div className="hidden sm:grid sm:grid-cols-3 gap-2.5 bg-slate-900 text-white rounded-xl p-3">
                        {previsualizacionNominaPestana1.pagosPersonal.map((pago, idx) => (
                          <div
                            key={`${pago.nombre}-${idx}`}
                            className="bg-slate-800/90 border border-slate-700 rounded-xl p-2.5 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <span className="font-black text-white text-xs block truncate">
                                {pago.nombre}{' '}
                                <span className="text-[10px] font-semibold text-amber-300">
                                  ({pago.puesto})
                                </span>
                              </span>
                              <span className="text-[11px] text-slate-300 block">
                                {pago.detalleBase}
                              </span>
                            </div>
                            <span className="text-sm font-black text-emerald-400 shrink-0">
                              {formatearMonedaUSD(pago.montoPagar)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                  {/* Observación opcional + Botón Guardar compacto en móvil */}
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-3">
                    <input
                      type="text"
                      placeholder="Observación opcional..."
                      value={observacionControl}
                      onChange={(e) => setObservacionControl(e.target.value)}
                      className="flex-1 h-9 sm:min-h-[48px] rounded-xl border border-slate-300 px-3 text-xs sm:text-sm font-medium text-slate-800 focus:border-amber-500 focus:outline-none"
                    />

                    <button
                      type="submit"
                      disabled={guardandoControl || !turnoControlId}
                      className="py-2.5 px-4 sm:min-h-[48px] sm:px-6 sm:py-3 inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-sm sm:text-base shadow-md shadow-emerald-600/20 transition cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      <Save className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                      <span>
                        {guardandoControl
                          ? 'Guardando...'
                          : 'Guardar Conteo y Liquidar'}
                      </span>
                    </button>
                  </div>

                  {errorControl && (
                    <div className="bg-rose-50 border-l-4 border-rose-600 px-3 py-2 rounded-xl text-xs sm:text-sm font-bold text-rose-800">
                      {errorControl}
                    </div>
                  )}

                  {mensajeControl && (
                    <div className="bg-emerald-50 border-l-4 border-emerald-600 px-3 py-2 rounded-xl text-xs sm:text-sm font-bold text-emerald-900 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>{mensajeControl}</span>
                    </div>
                  )}
                </>
              )}
            </form>
          </section>

          {/* Historial inferior de Pestaña 1: Tarjetas ultra-compactas de 2 líneas */}
          {turnosOrdenados.length > 0 && (
            <section className="bg-white rounded-2xl shadow-md border border-slate-200 overflow-hidden w-full">
              <div className="bg-slate-800 text-white px-3 sm:px-6 py-2.5 sm:py-3.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-400 shrink-0" />
                  <h4 className="font-extrabold text-xs sm:text-sm">
                    Registros Recientes (Tocar para editar)
                  </h4>
                </div>
                <span className="text-[11px] font-bold text-slate-300">
                  {Math.min(turnosOrdenados.length, 12)} turnos
                </span>
              </div>

              <div className="p-2.5 sm:p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-2.5 bg-slate-50/70">
                {turnosOrdenados.slice(0, 12).map((t) => {
                  const aud = esTurnoAuditado(t);
                  const seleccionado = String(t._id) === String(turnoControlId);
                  const rec = aud ? obtenerRecibidasSinAnillarTurno(t) : 0;
                  const maq = aud ? Number(t.contadorMaquina) || 0 : 0;
                  const dej = aud ? obtenerDejadasSinAnillarTurno(t) : 0;
                  const real = aud ? obtenerArmadurasProcesadasTurno(t) : 0;

                  return (
                    <button
                      key={t._id}
                      type="button"
                      onClick={() => seleccionarTurnoParaControl(t._id, turnosOrdenados, true)}
                      className={`text-left p-2.5 sm:p-3 rounded-xl border-2 transition cursor-pointer space-y-1 ${
                        seleccionado
                          ? 'bg-amber-50 border-amber-500 shadow-xs'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      {/* Línea 1: Fecha + Turno + Total Realizadas en badge verde */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-black text-xs text-slate-900 truncate">
                            <span className="sm:hidden">{formatearFechaCortaMovil(t.fecha)}</span>
                            <span className="hidden sm:inline">
                              {formatearFechaLegible(t.fecha)}
                            </span>
                          </span>
                          <span
                            className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded shrink-0 ${
                              t.tipoTurno === 'Primer Turno'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-sky-100 text-sky-900'
                            }`}
                          >
                            {t.tipoTurno === 'Primer Turno' ? '1° Turno' : '2° Turno'}
                          </span>
                        </div>

                        <span
                          className={`text-[11px] font-black px-2 py-0.5 rounded-full shrink-0 ${
                            aud
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                              : 'bg-amber-100 text-amber-900 border border-amber-300'
                          }`}
                        >
                          {aud ? `${real} uds.` : 'Pendiente'}
                        </span>
                      </div>

                      {/* Línea 2: Rec: X | Máq: Y | Dej: Z + icono discreto de editar */}
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 font-semibold">
                        <span className="truncate">
                          Rec: <strong className="text-slate-800">{aud ? rec : '--'}</strong> | Máq:{' '}
                          <strong className="text-slate-900">{aud ? maq : '--'}</strong> | Dej:{' '}
                          <strong className="text-amber-700">{aud ? dej : '--'}</strong>
                        </span>
                        <Pencil className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* =====================================================================
          PESTAÑA 2: HISTORIAL DE TURNOS Y CONTEO OFICIAL DE SUPERVISIÓN
          (MODO ESTRICTAMENTE DE SOLO LECTURA — COMPACTO EN MÓVIL)
         ===================================================================== */}
      {pestanaActiva === 'historial_turnos' && (
        <div className="space-y-3 sm:space-y-5">
          {/* 1. Comparativa Primer Turno vs. Segundo Turno */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-6">
            {/* Tarjeta Primer Turno */}
            <div className="bg-white rounded-2xl shadow-md border border-slate-200 p-3 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5 sm:pb-4 mb-2.5 sm:mb-4">
                <div className="flex items-center gap-2.5 sm:gap-3">
                  <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-amber-500/15 text-amber-600 flex items-center justify-center font-black text-xs sm:text-base shrink-0">
                    1°
                  </div>
                  <div>
                    <h3 className="font-extrabold text-sm sm:text-lg text-slate-900">
                      Primer Turno
                    </h3>
                    <p className="text-[11px] sm:text-xs text-slate-500 font-semibold">
                      {primerTurnoStats.turnosAuditados}/{primerTurnoStats.cantidadTurnos} auditados
                    </p>
                  </div>
                </div>
                <span className="px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full bg-amber-100 text-amber-800 text-[11px] sm:text-xs font-black">
                  Eficiencia: {primerTurnoStats.rendimiento}%
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 sm:gap-3 text-center">
                <div className="bg-slate-50 p-2 sm:p-3 rounded-xl">
                  <span className="text-[10px] sm:text-[11px] font-bold uppercase text-slate-400 block">
                    Máquina
                  </span>
                  <span className="text-base sm:text-xl font-black text-slate-800">
                    {primerTurnoStats.totalMaquina.toLocaleString('es-ES')}
                  </span>
                </div>
                <div className="bg-slate-50 p-2 sm:p-3 rounded-xl">
                  <span className="text-[10px] sm:text-[11px] font-bold uppercase text-slate-400 block">
                    Realizadas
                  </span>
                  <span className="text-base sm:text-xl font-black text-emerald-600">
                    {primerTurnoStats.totalEstabilizadas.toLocaleString('es-ES')}
                  </span>
                </div>
                <div className="bg-emerald-50 p-2 sm:p-3 rounded-xl border border-emerald-200">
                  <span className="text-[10px] sm:text-[11px] font-bold uppercase text-emerald-700 block">
                    Nómina
                  </span>
                  <span className="text-base sm:text-xl font-black text-emerald-700">
                    {formatearMonedaUSD(primerTurnoStats.totalNomina)}
                  </span>
                </div>
              </div>
            </div>

            {/* Tarjeta Segundo Turno */}
            <div className="bg-white rounded-2xl shadow-md border border-slate-200 p-3 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5 sm:pb-4 mb-2.5 sm:mb-4">
                <div className="flex items-center gap-2.5 sm:gap-3">
                  <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-sky-500/15 text-sky-600 flex items-center justify-center font-black text-xs sm:text-base shrink-0">
                    2°
                  </div>
                  <div>
                    <h3 className="font-extrabold text-sm sm:text-lg text-slate-900">
                      Segundo Turno
                    </h3>
                    <p className="text-[11px] sm:text-xs text-slate-500 font-semibold">
                      {segundoTurnoStats.turnosAuditados}/{segundoTurnoStats.cantidadTurnos}{' '}
                      auditados
                    </p>
                  </div>
                </div>
                <span className="px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full bg-sky-100 text-sky-800 text-[11px] sm:text-xs font-black">
                  Eficiencia: {segundoTurnoStats.rendimiento}%
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 sm:gap-3 text-center">
                <div className="bg-slate-50 p-2 sm:p-3 rounded-xl">
                  <span className="text-[10px] sm:text-[11px] font-bold uppercase text-slate-400 block">
                    Máquina
                  </span>
                  <span className="text-base sm:text-xl font-black text-slate-800">
                    {segundoTurnoStats.totalMaquina.toLocaleString('es-ES')}
                  </span>
                </div>
                <div className="bg-slate-50 p-2 sm:p-3 rounded-xl">
                  <span className="text-[10px] sm:text-[11px] font-bold uppercase text-slate-400 block">
                    Realizadas
                  </span>
                  <span className="text-base sm:text-xl font-black text-emerald-600">
                    {segundoTurnoStats.totalEstabilizadas.toLocaleString('es-ES')}
                  </span>
                </div>
                <div className="bg-emerald-50 p-2 sm:p-3 rounded-xl border border-emerald-200">
                  <span className="text-[10px] sm:text-[11px] font-bold uppercase text-emerald-700 block">
                    Nómina
                  </span>
                  <span className="text-base sm:text-xl font-black text-emerald-700">
                    {formatearMonedaUSD(segundoTurnoStats.totalNomina)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* 2. Filtros de Auditoría */}
          {renderizarBarraFiltros(true)}

          {/* 3. Reporte Oficial de Turnos (Solo Lectura) */}
          <section className="bg-white rounded-2xl shadow-md border border-slate-200 w-full overflow-hidden">
            <div className="bg-slate-900 text-white px-3.5 sm:px-6 py-3 sm:py-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 sm:w-5 sm:h-5 text-amber-400 shrink-0" />
                <div>
                  <h3 className="font-bold text-sm sm:text-lg">
                    Historial de Turnos y Conteo Oficial
                  </h3>
                  <p className="hidden sm:block text-[11px] text-slate-300">
                    Vista de reporte oficial (solo lectura). Para modificar un conteo, utilice la
                    Pestaña 1.
                  </p>
                </div>
              </div>
              <span className="text-xs font-bold bg-slate-800 text-amber-300 px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full shrink-0">
                {turnosFiltrados.length} turnos
              </span>
            </div>

            {turnosFiltrados.length === 0 ? (
              <div className="p-8 sm:p-12 text-center text-slate-500">
                <p className="font-bold text-sm sm:text-base text-slate-700">
                  No se encontraron turnos con los filtros seleccionados.
                </p>
                <p className="text-xs sm:text-sm mt-1">
                  Ajuste el rango de fechas o presione &quot;Ver Todo&quot;.
                </p>
              </div>
            ) : (
              <>
                {/* VISTA EN TARJETAS PARA MÓVILES Y TABLETS (block xl:hidden) — COMPACTA */}
                <div className="block xl:hidden p-2.5 sm:p-4 bg-slate-50/70 space-y-2.5 sm:space-y-3.5 w-full">
                  {turnosFiltrados.map((turno) => {
                    const expandido = turnoExpandidoId === turno._id;
                    const auditado = esTurnoAuditado(turno);
                    const cantRecibidas = auditado ? obtenerRecibidasSinAnillarTurno(turno) : 0;
                    const cantMaquina = auditado
                      ? Math.max(0, Number(turno.contadorMaquina) || 0)
                      : 0;
                    const cantDejadas = auditado ? obtenerDejadasSinAnillarTurno(turno) : 0;
                    const cantProcesadas = auditado ? obtenerArmadurasProcesadasTurno(turno) : 0;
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
                        className="bg-white rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-md transition-all p-3 sm:p-4 cursor-pointer select-none w-full"
                      >
                        {/* Fila Superior: Fecha, Turno y Estado */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                            <span className="font-black text-xs sm:text-base text-slate-900">
                              <span className="sm:hidden">
                                {formatearFechaCortaMovil(turno.fecha)}
                              </span>
                              <span className="hidden sm:inline">
                                {formatearFechaLegible(turno.fecha)}
                              </span>
                            </span>
                            <span
                              className={`inline-block px-2 py-0.5 rounded-lg text-[11px] sm:text-xs font-extrabold ${
                                turno.tipoTurno === 'Primer Turno'
                                  ? 'bg-amber-100 text-amber-900'
                                  : 'bg-sky-100 text-sky-900'
                              }`}
                            >
                              {turno.tipoTurno}
                            </span>
                            {turno.esProduccionInterna && (
                              <span className="inline-block px-2 py-0.5 rounded-lg text-[10px] sm:text-xs font-extrabold bg-purple-100 text-purple-900 border border-purple-200">
                                Prod. Interna ($0.00)
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            {auditado ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                <CheckCircle2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                                Auditado
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-extrabold bg-amber-100 text-amber-900 border border-amber-300">
                                <AlertCircle className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                                Pendiente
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
                        <div className="mt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex flex-wrap sm:flex-col items-start gap-1 sm:gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] sm:text-xs font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${
                                maqPresente
                                  ? 'bg-amber-50 text-amber-950 border-amber-200'
                                  : 'bg-slate-100 text-slate-500 border-slate-200'
                              }`}
                            >
                              <span className="text-[10px] uppercase font-extrabold opacity-75">
                                Máq:
                              </span>
                              <strong className={maqPresente ? 'text-slate-900' : 'text-rose-600'}>
                                {maqPresente ? puestoMaquina.trabajador : 'Falta'}
                              </strong>
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] sm:text-xs font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${
                                aniPresente
                                  ? 'bg-sky-50 text-sky-950 border-sky-200'
                                  : 'bg-slate-100 text-slate-500 border-slate-200'
                              }`}
                            >
                              <span className="text-[10px] uppercase font-extrabold opacity-75">
                                Ani:
                              </span>
                              <strong className={aniPresente ? 'text-slate-900' : 'text-slate-500'}>
                                {aniPresente ? puestoAnillador.trabajador : 'Falta'}
                              </strong>
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] sm:text-xs font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${
                                estPresente
                                  ? 'bg-emerald-50 text-emerald-950 border-emerald-200'
                                  : 'bg-slate-100 text-slate-500 border-slate-200'
                              }`}
                            >
                              <span className="text-[10px] uppercase font-extrabold opacity-75">
                                Est:
                              </span>
                              <strong className={estPresente ? 'text-slate-900' : 'text-slate-500'}>
                                {estPresente ? puestoEstabilizador.trabajador : 'Falta'}
                              </strong>
                            </span>
                          </div>

                          <div className="bg-slate-900 text-white px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-xl flex items-center justify-between sm:justify-start gap-2.5 text-[11px] sm:text-xs shrink-0">
                            <span>
                              <span className="text-slate-400">Ini:</span>{' '}
                              <strong className="text-emerald-400">
                                {turno.horaApertura || '--:--'}
                              </strong>
                            </span>
                            <span>
                              <span className="text-slate-400">Fin:</span>{' '}
                              <strong className="text-amber-400">
                                {turno.estado === 'Cerrado'
                                  ? turno.horaCierre || '--:--'
                                  : 'En curso'}
                              </strong>
                            </span>
                            <span className="font-black text-sky-300">
                              {calcularDuracionTurno(turno)}
                            </span>
                          </div>
                        </div>

                        {/* Cuadrícula de Métricas: Recibidas, Máquina, Dejadas, Realizadas (4 cols compactas) */}
                        <div className="bg-slate-50 rounded-xl p-2 grid grid-cols-4 gap-1.5 sm:gap-2 text-center border border-slate-100 my-2">
                          <div>
                            <span className="text-[9px] sm:text-[10px] font-bold uppercase text-slate-400 block">
                              Recibidas
                            </span>
                            <span className="text-xs sm:text-sm font-black text-slate-700">
                              {auditado ? cantRecibidas.toLocaleString('es-ES') : '--'}
                            </span>
                          </div>

                          <div>
                            <span className="text-[9px] sm:text-[10px] font-bold uppercase text-slate-400 block">
                              Máquina
                            </span>
                            <span className="text-xs sm:text-sm font-black text-slate-900">
                              {auditado ? cantMaquina.toLocaleString('es-ES') : '--'}
                            </span>
                          </div>

                          <div>
                            <span className="text-[9px] sm:text-[10px] font-bold uppercase text-slate-400 block">
                              Dejadas
                            </span>
                            <span className="text-xs sm:text-sm font-black text-amber-700">
                              {auditado ? cantDejadas.toLocaleString('es-ES') : '--'}
                            </span>
                          </div>

                          <div>
                            <span className="text-[9px] sm:text-[10px] font-bold uppercase text-slate-400 block">
                              Realizadas
                            </span>
                            <span className="text-emerald-600 font-black text-xs sm:text-sm">
                              {auditado ? cantProcesadas.toLocaleString('es-ES') : '--'}
                            </span>
                          </div>
                        </div>

                        {/* Pie de Tarjeta: Liquidación y Toggle Detalle */}
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          {auditado && liquidacion ? (
                            <div className="inline-flex items-center gap-1 bg-emerald-50 border border-emerald-200 text-emerald-800 px-2.5 py-1 rounded-xl text-xs sm:text-sm font-black">
                              <DollarSign className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              <span>
                                {formatearMonedaUSD(liquidacion.totalNominaTurno)}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] font-bold text-amber-700">
                              $0.00 (Sin auditar)
                            </span>
                          )}

                          <div className="inline-flex items-center gap-1 text-[11px] sm:text-xs font-bold text-slate-500 ml-auto">
                            <span>{expandido ? 'Ocultar' : 'Desglose'}</span>
                            {expandido ? (
                              <ChevronUp className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            )}
                          </div>
                        </div>

                        {/* Detalle Expandido (Solo Lectura) */}
                        {expandido && (
                          <div className="mt-2.5 pt-2.5 border-t border-slate-200 space-y-2 w-full">
                            {auditado && liquidacion ? (
                              <div className="rounded-xl border border-emerald-400/80 w-full overflow-hidden">
                                <div className="bg-slate-900 text-white flex items-center justify-between gap-2 px-3 py-2 text-xs w-full">
                                  <span className="font-extrabold">Desglose de Liquidación</span>
                                  <span className="bg-emerald-500 text-slate-950 font-black px-2 py-0.5 rounded-full">
                                    {formatearMonedaUSD(liquidacion.totalNominaTurno)}
                                  </span>
                                </div>

                                {turno.esProduccionInterna ? (
                                  <p className="p-2.5 text-xs font-bold text-purple-900 bg-purple-50">
                                    Producción Interna / Supervisor: genera $0.00 en nómina.
                                  </p>
                                ) : (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full p-2.5 bg-emerald-50/30">
                                    {liquidacion.pagosPersonal.map((pago, idx) => (
                                      <div
                                        key={`${pago.nombre}-${idx}`}
                                        className="w-full min-w-0 flex items-center justify-between p-2.5 rounded-xl border border-slate-200 bg-white gap-2"
                                      >
                                        <div className="min-w-0">
                                          <span className="font-black text-slate-900 text-xs sm:text-sm block">
                                            {pago.nombre}{' '}
                                            <span className="text-[10px] font-bold text-slate-500">
                                              ({pago.puesto})
                                            </span>
                                          </span>
                                          <span className="text-[11px] text-slate-500 block">
                                            {pago.detalleBase}
                                          </span>
                                        </div>
                                        <span className="text-sm font-black text-emerald-700 shrink-0">
                                          {formatearMonedaUSD(pago.montoPagar)}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <p className="text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                                Pendiente de conteo oficial. Cárguelo en la Pestaña 1 (&quot;Sin
                                Anillar&quot;).
                              </p>
                            )}

                            {turno.observacionesSupervisor && (
                              <p className="text-xs text-slate-600 bg-slate-50 p-2 rounded-xl border border-slate-200">
                                <strong>Obs.:</strong> {turno.observacionesSupervisor}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* VISTA EN TABLA DE ESCRITORIO (hidden xl:block) — 8 COLUMNAS EXACTAS, SOLO LECTURA */}
                <div className="hidden xl:block w-full overflow-hidden">
                  <table className="w-full table-auto text-left border-collapse">
                    <thead className="bg-slate-100 text-slate-600 text-[11px] font-extrabold uppercase tracking-wider border-b border-slate-200">
                      <tr>
                        <th className="w-[14%] min-w-[140px] py-3.5 px-3 whitespace-nowrap">
                          Fecha y Turno
                        </th>
                        <th className="w-[15%] min-w-[150px] py-3.5 px-3 whitespace-nowrap">
                          Horario
                        </th>
                        <th className="w-[22%] min-w-[205px] py-3.5 px-3">
                          Puestos y Asistencia
                        </th>
                        <th className="w-[9%] py-3.5 px-1.5 text-center leading-tight">
                          Recibidas Sin Anillar
                        </th>
                        <th className="w-[7%] py-3.5 px-1.5 text-center whitespace-nowrap">
                          Máquina
                        </th>
                        <th className="w-[9%] py-3.5 px-1.5 text-center leading-tight">
                          Dejadas Sin Anillar
                        </th>
                        <th className="w-[10%] py-3.5 px-1.5 text-center leading-tight">
                          Realizadas / Estabilizadas
                        </th>
                        <th className="w-[14%] min-w-[150px] py-3.5 px-3 text-right whitespace-nowrap">
                          Liquidación y Estado
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-sm">
                      {turnosFiltrados.map((turno) => {
                        const expandido = turnoExpandidoId === turno._id;
                        const auditado = esTurnoAuditado(turno);
                        const cantRecibidas = auditado ? obtenerRecibidasSinAnillarTurno(turno) : 0;
                        const cantMaquina = auditado
                          ? Math.max(0, Number(turno.contadorMaquina) || 0)
                          : 0;
                        const cantDejadas = auditado ? obtenerDejadasSinAnillarTurno(turno) : 0;
                        const cantProcesadas = auditado
                          ? obtenerArmadurasProcesadasTurno(turno)
                          : 0;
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
                        const liquidacion = auditado
                          ? calcularLiquidacionTurnoCliente(turno)
                          : null;

                        return (
                          <React.Fragment key={turno._id}>
                            <tr
                              onClick={() => toggleDetalleTurno(turno._id)}
                              className={`cursor-pointer hover:bg-slate-50/90 transition-colors select-none ${
                                expandido ? 'bg-slate-50/90' : ''
                              }`}
                              title="Haz clic para ver/ocultar el desglose individual de liquidación"
                            >
                              {/* 1. Fecha y Turno */}
                              <td className="w-[14%] min-w-[140px] py-3.5 px-3 align-middle whitespace-nowrap">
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

                              {/* 2. Horario */}
                              <td className="w-[15%] min-w-[150px] py-3.5 px-3 align-middle text-xs font-semibold whitespace-nowrap">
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

                              {/* 3. Puestos y Asistencia (Alineación vertical estricta en 3 filas) */}
                              <td className="w-[22%] min-w-[205px] py-3.5 px-3 align-middle">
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

                              {/* 4. Recibidas Sin Anillar */}
                              <td className="w-[9%] py-3.5 px-1.5 align-middle text-center font-bold text-slate-700 whitespace-nowrap">
                                {auditado ? cantRecibidas.toLocaleString('es-ES') : '--'}
                              </td>

                              {/* 5. Máquina */}
                              <td className="w-[7%] py-3.5 px-1.5 align-middle text-center font-black text-slate-900 whitespace-nowrap">
                                {auditado ? cantMaquina.toLocaleString('es-ES') : '--'}
                              </td>

                              {/* 6. Dejadas Sin Anillar */}
                              <td className="w-[9%] py-3.5 px-1.5 align-middle text-center font-bold text-amber-700 whitespace-nowrap">
                                {auditado ? cantDejadas.toLocaleString('es-ES') : '--'}
                              </td>

                              {/* 7. Realizadas / Estabilizadas */}
                              <td className="w-[10%] py-3.5 px-1.5 align-middle text-center font-black text-emerald-600 text-base whitespace-nowrap">
                                {auditado ? cantProcesadas.toLocaleString('es-ES') : '--'}
                              </td>

                              {/* 8. Liquidación y Estado (Solo lectura) */}
                              <td className="w-[14%] min-w-[150px] py-3.5 px-3 align-middle text-right whitespace-nowrap">
                                <div className="flex items-center justify-end gap-2 whitespace-nowrap">
                                  {auditado && liquidacion && (
                                    <span className="inline-block font-black text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-xl whitespace-nowrap">
                                      {formatearMonedaUSD(liquidacion.totalNominaTurno)}
                                    </span>
                                  )}
                                  {auditado ? (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-extrabold bg-emerald-100 text-emerald-800 whitespace-nowrap">
                                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                      Auditado
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-extrabold bg-amber-100 text-amber-900 border border-amber-300 whitespace-nowrap">
                                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                      Pendiente
                                    </span>
                                  )}
                                  {expandido ? (
                                    <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
                                  ) : (
                                    <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                                  )}
                                </div>
                              </td>
                            </tr>

                            {/* Fila expandible con desglose individual (Solo Lectura) */}
                            {expandido && (
                              <tr className="bg-slate-50/90">
                                <td colSpan="8" className="p-4 border-b-2 border-slate-300 w-full">
                                  <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-inner space-y-3 w-full">
                                    {auditado && liquidacion ? (
                                      <div className="rounded-xl border-2 border-emerald-500/80 w-full overflow-hidden">
                                        <div className="bg-slate-900 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 text-xs w-full">
                                          <div className="flex items-center gap-2 min-w-0">
                                            <DollarSign className="w-4 h-4 text-emerald-400 shrink-0" />
                                            <h4 className="font-extrabold text-sm break-words">
                                              Desglose Individual de Liquidación Oficial (
                                              {turno.tipoTurno} -{' '}
                                              {formatearFechaLegible(turno.fecha)})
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
                                            Turno en modo Producción Interna / Supervisor: genera
                                            $0.00 en nómina.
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
                                      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-950 font-semibold flex items-center gap-2">
                                        <Users className="w-5 h-5 text-amber-600 shrink-0" />
                                        <span>
                                          Este turno aún está pendiente de conteo oficial. Registre
                                          las cifras en la Pestaña 1 (&quot;Control de Armaduras Sin
                                          Anillar&quot;) para calcular su liquidación.
                                        </span>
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
      )}

      {/* =====================================================================
          PESTAÑA 3: RESUMEN POR TRABAJADOR (NÓMINA ACUMULADA A TRANSFERIR)
         ===================================================================== */}
      {pestanaActiva === 'resumen_nomina' && (
        <div className="space-y-3 sm:space-y-5">
          {renderizarBarraFiltros(false)}

          <ResumenTotalesFiltro
            turnosFiltrados={turnosFiltrados}
            fechaInicio={fechaInicio}
            fechaFin={fechaFin}
            cicloSeleccionado={cicloSeleccionado}
          />
        </div>
      )}
    </div>
  );
};

export default PanelSupervisor;
