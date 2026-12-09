import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import Aviso from '../components/Aviso'
import { useTransacciones } from '../hooks/useTransacciones'
import { useResumen6Meses } from '../hooks/useResumen6Meses'
import { useInversiones } from '../hooks/useInversiones'
import { useLimitesPresupuesto } from '../hooks/useLimitesPresupuesto'
import {
  calcEstadisticasMes, calcDisponibleReal, calcPatrimonioNeto, calcAnillosPresupuesto, calcProximoPagoTC,
} from '../lib/finanzas'
import { MESES, fechaLarga, diasRestantesMes } from '../lib/constants'
import { useSesion } from '../context/sesion'
import { useFechas } from '../hooks/useFechas'
import SelectorMes from '../components/SelectorMes'
import TituloGrande from '../components/TituloGrande'
import { IconoAjustes } from '../components/iconos'
import { CLASE_BOTON_TITULO } from '../lib/clasesUI'
import { useMontosOcultos } from '../hooks/useMontosOcultos'
import { useMonedas } from '../hooks/useMonedas'
import TarjetaPatrimonio from './dashboard/TarjetaPatrimonio'
import TarjetaDisponibleReal from './dashboard/TarjetaDisponibleReal'
import TarjetasTC from './dashboard/TarjetasTC'
import TarjetaPatrimonioNeto from './dashboard/TarjetaPatrimonioNeto'
import StatsMes from './dashboard/StatsMes'
import GraficaCategorias from './dashboard/GraficaCategorias'
import Grafica6Meses from './dashboard/Grafica6Meses'
import AnillosPresupuesto from './dashboard/AnillosPresupuesto'
import ProximoPago from './dashboard/ProximoPago'
import UltimosMovimientos from './dashboard/UltimosMovimientos'

export default function DashboardPage() {
  const {
    userId, coloresCategorias, cuentas, totalPatrimonio, resumenTCs, tarjetas,
    perfil, tiposCambio, error: errores,
  } = useSesion()
  const fechas = useFechas()
  const [mes, setMes] = useState(fechas.mesActual())
  const [oculto, alternarMontos] = useMontosOcultos()

  const { txns, loading, error: errorTxns } = useTransacciones(userId, mes)
  const { data: resumen6 } = useResumen6Meses(userId)
  const { resumen: resumenInv, error: errorInv } = useInversiones(userId)
  const { limites, error: errorLimites } = useLimitesPresupuesto(userId, mes)
  const errorCuentas = errores.cuentas

  // En quetzales: los movimientos de cuentas en dólares entran convertidos.
  const { txnsEnBase } = useMonedas()
  const stats = useMemo(() => calcEstadisticasMes(txnsEnBase(txns)), [txns, txnsEnBase])
  const disponibleReal = useMemo(
    // La moneda va a la advertencia, que cita un monto; los tipos de cambio,
    // al lado en dólares de las tarjetas bimoneda.
    () => calcDisponibleReal(totalPatrimonio, tarjetas, { moneda: perfil.moneda, locale: perfil.locale }, tiposCambio),
    [totalPatrimonio, tarjetas, perfil.moneda, perfil.locale, tiposCambio],
  )
  const patrimonioNeto = useMemo(
    () => calcPatrimonioNeto(totalPatrimonio, resumenInv.valor_total, tarjetas, tiposCambio),
    [totalPatrimonio, resumenInv.valor_total, tarjetas, tiposCambio],
  )

  const anillos = useMemo(
    () => calcAnillosPresupuesto(limites, stats.porCategoria),
    [limites, stats.porCategoria],
  )
  const proximoPago = calcProximoPagoTC(resumenTCs)

  const hoy = fechas.hoy()
  const esMesActual = mes === hoy.slice(0, 7)
  const quedan = diasRestantesMes(hoy)
  const pistaPresupuesto = !esMesActual ? undefined
    : quedan === 0 ? 'Último día del mes'
    : `Quedan ${quedan} ${quedan === 1 ? 'día' : 'días'} del mes`

  const [anio, mesNum] = mes.split('-').map(Number)
  const etiquetaMes = `${MESES[mesNum - 1]} ${anio}`

  return (
    <div className="max-w-lg mx-auto px-4 pb-6 space-y-5">
      <TituloGrande
        titulo="Resumen"
        sobretitulo={fechaLarga(hoy, perfil.locale)}
        accion={
          <Link to="/ajustes" aria-label="Ajustes" title="Ajustes" className={CLASE_BOTON_TITULO}>
            <IconoAjustes size={20} />
          </Link>
        }
      />

      <TarjetaPatrimonio
        total={totalPatrimonio}
        cuentas={cuentas}
        error={errorCuentas}
        oculto={oculto}
        onAlternar={alternarMontos}
      />

      {/*
        Las cifras derivadas se SUPRIMEN si las cuentas no cargaron: con un
        saldo 0 fantasma, calcDisponibleReal inventa una insolvencia y
        calcPatrimonioNeto un neto negativo. Era una clase entera de bug.
      */}
      {proximoPago && <ProximoPago tc={proximoPago.tc} resumen={proximoPago.resumen} />}

      {tarjetas.length > 0 && !errorCuentas && (
        <TarjetaDisponibleReal datos={disponibleReal} oculto={oculto} />
      )}

      {resumenTCs.length > 0 && <TarjetasTC resumenTCs={resumenTCs} />}

      {(resumenInv.capital_total > 0 || tarjetas.length > 0) && !errorCuentas && !errorInv && (
        <TarjetaPatrimonioNeto
          datos={patrimonioNeto}
          saldoCuentas={totalPatrimonio}
          valorInversiones={resumenInv.valor_total}
          oculto={oculto}
        />
      )}

      <div className="flex items-center justify-center">
        <SelectorMes mes={mes} onCambiar={setMes} />
      </div>

      {/* Un fetch fallido no se pinta como "sin movimientos": las cifras del
          mes quedarían en Q0.00, que afirma que no hubo movimiento en lugar de
          que no se pudo saber. */}
      {errorTxns ? (
        <Aviso>
          No se pudieron cargar los movimientos de {etiquetaMes}, así que las cifras del mes no se
          pueden mostrar. {errorTxns}
        </Aviso>
      ) : (
        <>
          <StatsMes stats={stats} />
          {/* Con la consulta de límites caída, la sección se calla: un anillo
              vacío afirmaría "no tenés presupuestos", que no se sabe. */}
          {!loading && !errorLimites && anillos.length > 0 && (
            <AnillosPresupuesto anillos={anillos} coloresCategorias={coloresCategorias} pista={pistaPresupuesto} />
          )}
          <UltimosMovimientos txns={txns} coloresCategorias={coloresCategorias} />
          <GraficaCategorias porCategoria={stats.porCategoria} coloresCategorias={coloresCategorias} />
          <Grafica6Meses resumen={resumen6} />

          {loading && <p className="text-textDim text-center text-sm">Cargando...</p>}
          {!loading && txns.length === 0 && (
            <div className="vidrio-panel rounded-tarjeta p-6 text-center">
              <p className="text-textDim text-sm">Sin movimientos en {etiquetaMes}</p>
              <p className="text-textDim text-xs mt-1">Agrega el primero con el botón +</p>
            </div>
          )}
        </>
      )}
    </div>
  )
}
