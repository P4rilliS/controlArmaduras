import React, { useState, useEffect, useCallback, useMemo } from 'react';
import BarraNavegacion from './componentes/BarraNavegacion';
import FormularioRegistro, { obtenerHoraAutomatica } from './componentes/FormularioRegistro';
import ModalSupervisor from './componentes/ModalSupervisor';
import PanelSupervisor from './componentes/PanelSupervisor';
import { obtenerResumenEquipoTurno } from './utilidades/exportarExcel';
import {
  CLAVE_TOKEN_TURNO_ACTIVO,
  generarTokenDispositivo,
  obtenerTokenLocalDispositivo,
  consultarTurnoActivo,
  crearNuevoTurno,
  reclamarControlDispositivo,
  actualizarMetadatosTurno,
  finalizarTurnoActivo,
  guardarYCerrarTurnoCompleto,
  verificarPinSupervisor
} from './servicios/apiTurnos';
import {
  CheckCircle2,
  AlertCircle,
  Smartphone,
  X,
  RefreshCw,
  ArrowRightLeft
} from 'lucide-react';

const CLAVE_STORAGE_HISTORIAL = 'control_armaduras_historial_local';
const CLAVE_STORAGE_ACTIVO = 'control_armaduras_turno_activo';

/**
 * Componente principal de la Aplicación PWA de Control de Producción e Inventario de Armaduras.
 * Flujo operativo simplificado en planta (solo apertura con asistencia y cierre de turno)
 * y auditoría/liquidación financiera centralizada en el Panel del Supervisor.
 */
const Aplicacion = () => {
  const [turnoActual, setTurnoActual] = useState(null);
  const [tokenLocalDispositivo, setTokenLocalDispositivo] = useState(() =>
    obtenerTokenLocalDispositivo()
  );

  const [historialLocal, setHistorialLocal] = useState(() => {
    try {
      const guardado = localStorage.getItem(CLAVE_STORAGE_HISTORIAL);
      return guardado ? JSON.parse(guardado) : [];
    } catch {
      return [];
    }
  });

  const [conexionServidor, setConexionServidor] = useState(true);
  const [cargandoAccion, setCargandoAccion] = useState(false);
  const [notificacion, setNotificacion] = useState(null);

  // Estados del Panel Exclusivo de Supervisión (protegido con clave de acceso)
  const [modalSupervisorAbierto, setModalSupervisorAbierto] = useState(false);
  const [modoSupervisor, setModoSupervisor] = useState(false);
  const [claveSupervisorActiva, setClaveSupervisorActiva] = useState('');

  // Estados para instalación como App Móvil Nativa (PWA - beforeinstallprompt)
  const [eventoInstalacionPWA, setEventoInstalacionPWA] = useState(null);
  const [esModoStandalone, setEsModoStandalone] = useState(false);
  const [modalGuiaPWA, setModalGuiaPWA] = useState(false);

  const mostrarMensaje = useCallback((texto, tipo = 'exito') => {
    setNotificacion({ texto, tipo });
    setTimeout(() => {
      setNotificacion((actual) => (actual?.texto === texto ? null : actual));
    }, 4500);
  }, []);

  useEffect(() => {
    const instalacionActiva =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;
    setEsModoStandalone(instalacionActiva);

    const capturarPromptInstalacion = (evento) => {
      evento.preventDefault();
      setEventoInstalacionPWA(evento);
    };

    const confirmarAppInstalada = () => {
      setEventoInstalacionPWA(null);
      setEsModoStandalone(true);
      setModalGuiaPWA(false);
      mostrarMensaje('¡Aplicación instalada exitosamente en su teléfono o tablet!');
    };

    window.addEventListener('beforeinstallprompt', capturarPromptInstalacion);
    window.addEventListener('appinstalled', confirmarAppInstalada);

    return () => {
      window.removeEventListener('beforeinstallprompt', capturarPromptInstalacion);
      window.removeEventListener('appinstalled', confirmarAppInstalada);
    };
  }, [mostrarMensaje]);

  const manejarInstalarPWA = async () => {
    if (eventoInstalacionPWA) {
      eventoInstalacionPWA.prompt();
      const { outcome } = await eventoInstalacionPWA.userChoice;
      if (outcome === 'accepted') {
        setEventoInstalacionPWA(null);
      }
    } else {
      setModalGuiaPWA(true);
    }
  };

  const guardarRespaldoLocal = (turno, listaHistorial = historialLocal) => {
    try {
      if (turno) {
        localStorage.setItem(CLAVE_STORAGE_ACTIVO, JSON.stringify(turno));
      } else {
        localStorage.removeItem(CLAVE_STORAGE_ACTIVO);
      }
      localStorage.setItem(CLAVE_STORAGE_HISTORIAL, JSON.stringify(listaHistorial));
    } catch {
      // Ignorar errores de cuota de almacenamiento
    }
  };

  const sincronizarTurnoConServidor = useCallback(async (silencioso = false) => {
    try {
      const respuesta = await consultarTurnoActivo();
      setConexionServidor(true);
      setTokenLocalDispositivo(obtenerTokenLocalDispositivo());

      if (respuesta.turno && respuesta.turno.estado === 'En Progreso') {
        setTurnoActual(respuesta.turno);
        localStorage.setItem(CLAVE_STORAGE_ACTIVO, JSON.stringify(respuesta.turno));
      } else {
        setTurnoActual(null);
        localStorage.removeItem(CLAVE_STORAGE_ACTIVO);
      }
    } catch {
      setConexionServidor(false);
      if (!silencioso) {
        try {
          const turnoGuardado = localStorage.getItem(CLAVE_STORAGE_ACTIVO);
          if (turnoGuardado) {
            const parsed = JSON.parse(turnoGuardado);
            if (parsed && parsed.estado === 'En Progreso') {
              setTurnoActual(parsed);
            }
          }
        } catch {
          // Sin respaldo previo
        }
      }
    }
  }, []);

  useEffect(() => {
    sincronizarTurnoConServidor(false);

    const intervalo = setInterval(() => {
      sincronizarTurnoConServidor(true);
    }, 8000);

    return () => clearInterval(intervalo);
  }, [sincronizarTurnoConServidor]);

  const turnoEnProgreso = Boolean(turnoActual && turnoActual.estado === 'En Progreso');
  const esDispositivoAutorizado = Boolean(
    !turnoEnProgreso ||
      (tokenLocalDispositivo &&
        turnoActual?.tokenDispositivo &&
        String(tokenLocalDispositivo).trim() === String(turnoActual.tokenDispositivo).trim())
  );
  const enModoConsulta = Boolean(turnoEnProgreso && !esDispositivoAutorizado);

  /**
   * Inicia un nuevo turno registrando los 3 puestos y el token maestro del dispositivo.
   */
  const manejarIniciarOActualizarTurno = async (datosTurno) => {
    setCargandoAccion(true);
    try {
      if (turnoActual && turnoActual._id && !String(turnoActual._id).startsWith('local-')) {
        const respuesta = await actualizarMetadatosTurno(turnoActual._id, datosTurno);
        setTurnoActual(respuesta.turno);
        guardarRespaldoLocal(respuesta.turno);
        setConexionServidor(true);
        mostrarMensaje(respuesta.mensaje || 'Datos del equipo actualizados.');
        return respuesta.turno;
      } else if (!turnoActual || !turnoActual._id) {
        const nuevoTokenDispositivo = generarTokenDispositivo();
        localStorage.setItem(CLAVE_TOKEN_TURNO_ACTIVO, nuevoTokenDispositivo);
        setTokenLocalDispositivo(nuevoTokenDispositivo);

        const respuesta = await crearNuevoTurno({
          ...datosTurno,
          tokenDispositivo: nuevoTokenDispositivo
        });

        const tokenConfirmado =
          respuesta.turno?.tokenDispositivo || nuevoTokenDispositivo;
        localStorage.setItem(CLAVE_TOKEN_TURNO_ACTIVO, tokenConfirmado);
        setTokenLocalDispositivo(tokenConfirmado);

        setTurnoActual(respuesta.turno);
        guardarRespaldoLocal(respuesta.turno);
        setConexionServidor(true);
        mostrarMensaje(respuesta.mensaje || 'Turno iniciado correctamente en este dispositivo.');
        return respuesta.turno;
      } else {
        const actualizado = {
          ...turnoActual,
          ...datosTurno,
          updatedAt: new Date().toISOString()
        };
        setTurnoActual(actualizado);
        guardarRespaldoLocal(actualizado);
        mostrarMensaje('Datos del turno actualizados en respaldo local.');
        return actualizado;
      }
    } catch (error) {
      if (error.turnoActivo) {
        setTurnoActual(error.turnoActivo);
        guardarRespaldoLocal(error.turnoActivo);
        setConexionServidor(true);
        mostrarMensaje(error.message, 'error');
        return error.turnoActivo;
      }

      if (error.message.includes('Failed to fetch') || error.message.includes('NetworkError')) {
        setConexionServidor(false);

        if (turnoActual && turnoActual.estado === 'En Progreso') {
          mostrarMensaje(
            'No se puede iniciar un nuevo turno: ya existe un turno activo en planta. Debe ser cerrado primero.',
            'error'
          );
          return turnoActual;
        }

        const ahoraISO = new Date().toISOString();
        const horaActual = obtenerHoraAutomatica();
        const tokenLocalGenerado = generarTokenDispositivo();
        localStorage.setItem(CLAVE_TOKEN_TURNO_ACTIVO, tokenLocalGenerado);
        setTokenLocalDispositivo(tokenLocalGenerado);

        const nuevoLocal = {
          _id: `local-${Date.now()}`,
          fecha: ahoraISO,
          fechaApertura: ahoraISO,
          horaApertura: horaActual,
          fechaCierre: null,
          horaCierre: '',
          tipoTurno: datosTurno.tipoTurno,
          esProduccionInterna: Boolean(datosTurno.esProduccionInterna),
          puestoMaquina: datosTurno.puestoMaquina,
          puestoAnillador: datosTurno.puestoAnillador,
          puestoEstabilizador: datosTurno.puestoEstabilizador,
          encargado: datosTurno.encargado,
          operadores: datosTurno.operadores,
          contadorMaquina: 0,
          armadurasProcesadas: 0,
          totalEstabilizadas: 0,
          diferencia: 0,
          auditadoPorSupervisor: false,
          estado: 'En Progreso',
          tokenDispositivo: tokenLocalGenerado,
          createdAt: ahoraISO
        };
        setTurnoActual(nuevoLocal);
        guardarRespaldoLocal(nuevoLocal);
        mostrarMensaje('Turno iniciado en modo respaldo local (sin conexión a MongoDB).', 'alerta');
        return nuevoLocal;
      }
      mostrarMensaje(error.message, 'error');
      return null;
    } finally {
      setCargandoAccion(false);
    }
  };

  /**
   * Transfiere el control del turno en progreso a este teléfono o computadora.
   */
  const manejarReclamarControlDispositivo = async () => {
    if (!turnoActual || turnoActual.estado !== 'En Progreso') return;

    const confirmado = window.confirm(
      '¿Deseas transferir el control del turno a este dispositivo? El dispositivo anterior perderá los permisos de edición.'
    );
    if (!confirmado) return;

    setCargandoAccion(true);
    try {
      const nuevoToken = generarTokenDispositivo();

      if (!String(turnoActual._id).startsWith('local-')) {
        const respuesta = await reclamarControlDispositivo(turnoActual._id, nuevoToken);
        const tokenFinal = respuesta.turno?.tokenDispositivo || nuevoToken;
        localStorage.setItem(CLAVE_TOKEN_TURNO_ACTIVO, tokenFinal);
        setTokenLocalDispositivo(tokenFinal);
        setTurnoActual(respuesta.turno);
        guardarRespaldoLocal(respuesta.turno);
        setConexionServidor(true);
        mostrarMensaje(
          respuesta.mensaje || 'Control del turno transferido exitosamente a este dispositivo.'
        );
      } else {
        localStorage.setItem(CLAVE_TOKEN_TURNO_ACTIVO, nuevoToken);
        setTokenLocalDispositivo(nuevoToken);
        const actualizado = {
          ...turnoActual,
          tokenDispositivo: nuevoToken
        };
        setTurnoActual(actualizado);
        guardarRespaldoLocal(actualizado);
        mostrarMensaje('Control del turno asignado a este dispositivo.');
      }
    } catch (error) {
      mostrarMensaje(
        error.message || 'No se pudo reclamar el control del turno en este dispositivo.',
        'error'
      );
    } finally {
      setCargandoAccion(false);
    }
  };

  /**
   * Cierra el turno en planta sin exigir lotes parciales ni contador de máquina.
   * Queda en estado "Cerrado" y "Pendiente de conteo" para que el supervisor lo audite y liquide.
   */
  const manejarCerrarTurno = async () => {
    if (!turnoActual || enModoConsulta) return false;
    setCargandoAccion(true);

    try {
      if (!String(turnoActual._id).startsWith('local-')) {
        const respuesta = await finalizarTurnoActivo(turnoActual._id);
        const turnoCerrado = respuesta.turno;
        setTurnoActual(null);

        localStorage.removeItem(CLAVE_TOKEN_TURNO_ACTIVO);
        setTokenLocalDispositivo('');

        const nuevoHistorial = [
          turnoCerrado,
          ...historialLocal.filter((t) => t._id !== turnoCerrado._id)
        ];
        setHistorialLocal(nuevoHistorial);
        guardarRespaldoLocal(null, nuevoHistorial);
        setConexionServidor(true);
        mostrarMensaje(
          'Turno cerrado exitosamente. Quedó listo para el conteo oficial y liquidación del supervisor.'
        );
        return true;
      } else {
        try {
          const respuesta = await guardarYCerrarTurnoCompleto({
            fecha: turnoActual.fecha,
            fechaApertura: turnoActual.fechaApertura,
            horaApertura: turnoActual.horaApertura,
            tipoTurno: turnoActual.tipoTurno,
            esProduccionInterna: turnoActual.esProduccionInterna,
            puestoMaquina: turnoActual.puestoMaquina,
            puestoAnillador: turnoActual.puestoAnillador,
            puestoEstabilizador: turnoActual.puestoEstabilizador,
            encargado: turnoActual.encargado,
            operadores: turnoActual.operadores
          });
          const turnoCerradoRemoto = respuesta.turno;
          setTurnoActual(null);

          localStorage.removeItem(CLAVE_TOKEN_TURNO_ACTIVO);
          setTokenLocalDispositivo('');

          const nuevoHistorial = [
            turnoCerradoRemoto,
            ...historialLocal.filter(
              (t) => t._id !== turnoActual._id && t._id !== turnoCerradoRemoto._id
            )
          ];
          setHistorialLocal(nuevoHistorial);
          guardarRespaldoLocal(null, nuevoHistorial);
          setConexionServidor(true);
          mostrarMensaje(
            'Turno sincronizado y cerrado en MongoDB. Pendiente de conteo oficial del supervisor.'
          );
          return true;
        } catch {
          const ahoraCierreISO = new Date().toISOString();
          const horaCierreActual = obtenerHoraAutomatica();
          const turnoCerradoLocal = {
            ...turnoActual,
            fechaCierre: ahoraCierreISO,
            horaCierre: horaCierreActual,
            contadorMaquina: 0,
            armadurasProcesadas: 0,
            totalEstabilizadas: 0,
            diferencia: 0,
            auditadoPorSupervisor: false,
            estado: 'Cerrado',
            updatedAt: ahoraCierreISO
          };
          setTurnoActual(null);
          localStorage.removeItem(CLAVE_TOKEN_TURNO_ACTIVO);
          setTokenLocalDispositivo('');

          const nuevoHistorial = [turnoCerradoLocal, ...historialLocal];
          setHistorialLocal(nuevoHistorial);
          guardarRespaldoLocal(null, nuevoHistorial);
          mostrarMensaje('Turno cerrado y guardado en el historial local.');
          return true;
        }
      }
    } catch (error) {
      mostrarMensaje(error.message || 'Error al cerrar el turno.', 'error');
      sincronizarTurnoConServidor(true);
      return false;
    } finally {
      setCargandoAccion(false);
    }
  };

  /**
   * Valida la clave de acceso confidencial del supervisor para desbloquear el panel financiero.
   */
  const manejarAutenticacionSupervisor = async (claveIngresada) => {
    setCargandoAccion(true);
    try {
      await verificarPinSupervisor(claveIngresada);
      setClaveSupervisorActiva(claveIngresada);
      setModoSupervisor(true);
      setModalSupervisorAbierto(false);
      mostrarMensaje('Bienvenido al Panel Exclusivo de Supervisión y Liquidación.');
      return { exito: true };
    } catch (error) {
      if (
        (error.message.includes('Failed to fetch') ||
          error.message.includes('NetworkError')) &&
        claveIngresada === '1234'
      ) {
        setClaveSupervisorActiva(claveIngresada);
        setModoSupervisor(true);
        setModalSupervisorAbierto(false);
        return { exito: true };
      }
      return {
        exito: false,
        mensaje: error.message || 'Clave de supervisor incorrecta.'
      };
    } finally {
      setCargandoAccion(false);
    }
  };

  const listaRespaldoParaSupervisor = useMemo(
    () =>
      turnoActual
        ? [
            turnoActual,
            ...historialLocal.filter((t) => t._id !== turnoActual._id)
          ]
        : historialLocal,
    [turnoActual, historialLocal]
  );

  return (
    <div className="min-h-screen flex flex-col bg-slate-100 w-full overflow-x-hidden">
      {/* Barra Superior de Planta */}
      <BarraNavegacion
        turnoActual={turnoActual}
        modoSupervisor={modoSupervisor}
        alAbrirModalSupervisor={() => setModalSupervisorAbierto(true)}
        alSalirModoSupervisor={() => {
          setModoSupervisor(false);
          setClaveSupervisorActiva('');
        }}
        conexionServidor={conexionServidor}
        mostrarBotonInstalarPWA={!esModoStandalone}
        alInstalarPWA={manejarInstalarPWA}
      />

      {/* Banner destacado de instalación PWA */}
      {eventoInstalacionPWA && !esModoStandalone && (
        <div className="bg-blue-700 text-white px-4 py-3 shadow-md">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-center sm:text-left">
              <Smartphone className="w-5 h-5 text-amber-300 shrink-0" />
              <span>
                Instale <strong>Control de Armaduras</strong> en su teléfono o tablet para abrirla a
                pantalla completa.
              </span>
            </div>
            <button
              type="button"
              onClick={manejarInstalarPWA}
              className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm shadow transition cursor-pointer shrink-0"
            >
              Instalar App en el Teléfono
            </button>
          </div>
        </div>
      )}

      {/* BANNER INFORMATIVO DE MODO SOLO LECTURA / CONSULTA Y BOTÓN DE RELEVO */}
      {!modoSupervisor && enModoConsulta && (
        <div className="bg-amber-100 border-b-2 border-amber-400 px-3 sm:px-6 py-3.5 shadow-sm">
          <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
            <div className="text-amber-950 text-xs sm:text-sm font-bold leading-snug">
              👀 Modo Consulta: Turno activo ({' '}
              <span className="underline decoration-amber-600 font-black">
                {obtenerResumenEquipoTurno(turnoActual)}
              </span>
              ). El cierre del turno está bloqueado en este dispositivo.
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full md:w-auto justify-end shrink-0">
              <button
                type="button"
                onClick={() => sincronizarTurnoConServidor(false)}
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white hover:bg-amber-50 text-slate-700 border border-amber-300 font-bold text-xs inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Actualizar</span>
              </button>

              <button
                type="button"
                disabled={cargandoAccion}
                onClick={manejarReclamarControlDispositivo}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-amber-300 font-bold text-xs inline-flex items-center gap-1.5 shadow-sm transition cursor-pointer"
              >
                <ArrowRightLeft className="w-3.5 h-3.5 shrink-0" />
                <span>Reclamar control en este dispositivo</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Notificaciones flotantes */}
      {notificacion && (
        <div className="max-w-7xl mx-auto w-full px-3 sm:px-6 lg:px-8 pt-4">
          <div
            className={`p-4 rounded-2xl shadow-md border flex items-center justify-between gap-3 font-bold text-sm sm:text-base ${
              notificacion.tipo === 'error'
                ? 'bg-rose-600 text-white border-rose-700'
                : notificacion.tipo === 'alerta'
                ? 'bg-amber-500 text-slate-950 border-amber-600'
                : 'bg-emerald-600 text-white border-emerald-700'
            }`}
          >
            <div className="flex items-center gap-2.5">
              {notificacion.tipo === 'error' || notificacion.tipo === 'alerta' ? (
                <AlertCircle className="w-5 h-5 shrink-0" />
              ) : (
                <CheckCircle2 className="w-5 h-5 shrink-0" />
              )}
              <span>{notificacion.texto}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotificacion(null)}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center opacity-80 hover:opacity-100 font-black cursor-pointer"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Contenido Principal Responsivo */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6">
        {modoSupervisor ? (
          <PanelSupervisor
            claveSupervisor={claveSupervisorActiva}
            turnoActivo={turnoEnProgreso ? turnoActual : null}
            turnosRespaldoLocal={listaRespaldoParaSupervisor}
          />
        ) : (
          <div className="w-full py-2 sm:py-4">
            <FormularioRegistro
              turnoActual={turnoEnProgreso ? turnoActual : null}
              esDispositivoAutorizado={esDispositivoAutorizado}
              alReclamarControlDispositivo={manejarReclamarControlDispositivo}
              alIniciarOActualizarTurno={manejarIniciarOActualizarTurno}
              alCerrarTurno={manejarCerrarTurno}
              cargandoAccion={cargandoAccion}
            />
          </div>
        )}
      </main>

      {/* Pie de página institucional */}
      <footer className="bg-slate-900 text-slate-400 text-xs py-4 border-t border-slate-800 mt-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2 text-center sm:text-left">
          <span>
            Sistema Industrial de Control de Producción y Nómina de Armaduras · PWA Instalable
          </span>
          <span>Control Centralizado por Supervisión · Nómina Autorizada de Planta</span>
        </div>
      </footer>

      {/* Modal de Autenticación del Supervisor */}
      <ModalSupervisor
        abierto={modalSupervisorAbierto}
        alCerrar={() => setModalSupervisorAbierto(false)}
        alAutenticar={manejarAutenticacionSupervisor}
        cargando={cargandoAccion}
      />

      {/* Modal de Guía de Instalación PWA */}
      {modalGuiaPWA && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="bg-blue-700 text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Smartphone className="w-6 h-6 text-amber-300 shrink-0" />
                <h3 className="font-extrabold text-base">Instalar App en el Teléfono</h3>
              </div>
              <button
                type="button"
                onClick={() => setModalGuiaPWA(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-white/80 hover:text-white hover:bg-blue-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-sm text-slate-700">
              <p className="font-semibold text-slate-900">
                Siga estos pasos según su dispositivo para instalar <strong>Armaduras</strong> en su
                pantalla de inicio a pantalla completa:
              </p>

              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-1">
                <span className="font-extrabold text-blue-700 block">
                  En Teléfonos o Tablets Android (Chrome / Edge):
                </span>
                <p>
                  1. Toque el botón de menú del navegador (<strong>⋮</strong> arriba a la derecha).
                </p>
                <p>
                  2. Seleccione <strong>&quot;Instalar aplicación&quot;</strong> o{' '}
                  <strong>&quot;Agregar a la pantalla principal&quot;</strong>.
                </p>
              </div>

              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-1">
                <span className="font-extrabold text-slate-800 block">
                  En iPhone o iPad (Safari):
                </span>
                <p>
                  1. Toque el botón de compartir (<strong>⎋</strong> en la barra inferior).
                </p>
                <p>
                  2. Deslice hacia abajo y toque <strong>&quot;Agregar a inicio&quot;</strong>.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setModalGuiaPWA(false)}
                className="w-full min-h-[48px] py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold cursor-pointer"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Aplicacion;
