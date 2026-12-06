// src/pages/TarjetaHistorialPage.tsx
import { useState } from 'react'
import { useParams } from 'react-router-dom'
import Aviso from '../components/Aviso'
import Hoja from '../components/Hoja'
import Segmentado from '../components/Segmentado'
import TituloGrande from '../components/TituloGrande'
import { IconoChevron, IconoDocumento } from '../components/iconos'
import EstadoVacio from '../components/EstadoVacio'
import { montoEnTarjeta, useCiclosTC, type CicloTC, type TransaccionCiclo } from '../hooks/useCiclosTC'
import { useMoneda } from '../hooks/useMoneda'
import { useMonedas } from '../hooks/useMonedas'
import { useSesion } from '../context/sesion'
import { diaEn } from '../lib/constants'
import type { MonedaCuenta } from '../lib/finanzas'

const MESES_LOCAL = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
]

const ESTADO_BADGE: Record<string, { label: string; cls: string }> = {
  abierto:  { label: 'Abierto',  cls: 'bg-accent/15 text-accent' },
  cerrado:  { label: 'Cerrado',  cls: 'bg-warning/15 text-warning' },
  pagado:   { label: 'Pagado',   cls: 'bg-success/15 text-success' },
}

/** '2026-09-21' → '21 sep'. Recibe el día ya resuelto en la zona del perfil. */
function formatDia(dia: string): string {
  const [, m, d] = dia.split('-').map(Number)
  return `${d} ${MESES_LOCAL[m - 1].slice(0, 3).toLowerCase()}`
}

function formatPeriodo(inicio: string, cierre: string): string {
  const [, im, id] = inicio.split('-').map(Number)
  const [, cm, cd] = cierre.split('-').map(Number)
  return `${id} ${MESES_LOCAL[im - 1].slice(0, 3)} – ${cd} ${MESES_LOCAL[cm - 1].slice(0, 3)}`
}

export default function TarjetaHistorialPage() {
  const fmt = useMoneda()
  const { etiqueta } = useMonedas()
  const { id: tarjetaId = '' } = useParams<{ id: string }>()
  const { userId, tarjetas, perfil } = useSesion()
  const tc = tarjetas.find(t => t.id === tarjetaId)

  // Una bimoneda tiene dos historiales: el saldo en dólares es otra fila, con
  // sus propios ciclos (que cierran junto con los de la tarjeta).
  const [moneda, setMoneda] = useState<MonedaCuenta>('GTQ')
  const idCiclos = moneda === 'USD' && tc?.dolares ? tc.dolares.id : tarjetaId
  const { ciclos, loading, error, fetchTransaccionesCiclo } = useCiclosTC(userId, idCiclos)
  const dinero = (centavos: number) => fmt(centavos, moneda)

  // Modal de transacciones
  const [cicloSelId, setCicloSelId]   = useState<string | null>(null)
  const [txns, setTxns]               = useState<TransaccionCiclo[]>([])
  const [loadingTxns, setLoadingTxns] = useState(false)
  const [errTxns, setErrTxns]         = useState<string | null>(null)

  const abrirModal = async (ciclo: CicloTC) => {
    setCicloSelId(ciclo.id)
    setTxns([])
    setErrTxns(null)
    setLoadingTxns(true)
    try {
      const data = await fetchTransaccionesCiclo(ciclo.id)
      setTxns(data)
    } catch (e: unknown) {
      setErrTxns(e instanceof Error ? e.message : 'Error al cargar transacciones')
    } finally {
      setLoadingTxns(false)
    }
  }

  const cerrarModal = () => { setCicloSelId(null); setTxns([]) }

  const cicloSel = ciclos.find(c => c.id === cicloSelId) ?? null

  // Totales del modal separados por tipo: sumar cargos y pagos juntos daría un
  // número sin significado (y contradiría las métricas del ciclo). En la moneda
  // de la tarjeta: un pago desde otra moneda cuenta lo que bajó la deuda.
  const cargosModal = txns.reduce((s, t) => t.tipo === 'gasto_tc' ? s + montoEnTarjeta(t) : s, 0)
  const pagosModal  = txns.reduce((s, t) => t.tipo === 'pago_tc'  ? s + montoEnTarjeta(t) : s, 0)

  return (
    <div className="max-w-lg mx-auto px-4 pb-6">

      <div className="mb-6">
        <TituloGrande
          titulo={tc?.nombre ?? 'Historial'}
          subtitulo="Estados de cuenta"
          volver={{ a: '/tarjetas', etiqueta: 'Tarjetas' }}
        />
      </div>

      {tc?.dolares && (
        <div className="mb-4">
          <Segmentado
            opciones={(['GTQ', 'USD'] as const).map(id => ({ id, etiqueta: etiqueta(id) }))}
            valor={moneda} onCambiar={setMoneda} etiqueta="Moneda del estado de cuenta"
          />
        </div>
      )}

      {/* Dentro de la página y no en su lugar: al cambiar de moneda el título y
          el control se quedan, y solo la lista espera. */}
      {loading && (
        <div className="flex items-center justify-center h-32">
          <p className="text-textDim text-sm">Cargando...</p>
        </div>
      )}

      {error && (
        <Aviso clase="mb-4">{error}</Aviso>
      )}

      {!loading && ciclos.length === 0 && !error && (
        <EstadoVacio
          icono={<IconoDocumento size={26} />}
          titulo="Sin ciclos registrados"
          pista="Los ciclos aparecen al registrar cargos."
        />
      )}

      {/* Lista de ciclos */}
      <div className="flex flex-col gap-3">
        {!loading && ciclos.map(ciclo => {
          const badge = ESTADO_BADGE[ciclo.estado] ?? ESTADO_BADGE['cerrado']
          return (
            <div key={ciclo.id} className="vidrio-panel rounded-tarjeta p-4">
              {/* Encabezado del ciclo */}
              <div className="flex justify-between items-start mb-3">
                <div>
                  <p className="text-text text-sm font-semibold">
                    {formatPeriodo(ciclo.fecha_inicio, ciclo.fecha_cierre)}
                  </p>
                  <p className="text-textDim text-xs mt-0.5">
                    Pago: {ciclo.fecha_pago}
                  </p>
                  {/* El período de arriba es el TEÓRICO; esto es cuándo se
                      cerró de verdad. Se muestran los dos porque casi nunca
                      coinciden: el usuario cierra cuando quiere. Un ciclo
                      cerrado sin instante es de antes de la tarea 4.1. */}
                  {ciclo.cerrado_at && (
                    <p className="text-textDim text-xs mt-0.5">
                      Cerrado el {formatDia(diaEn(ciclo.cerrado_at, perfil.zona_horaria))}
                    </p>
                  )}
                </div>
                <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${badge.cls}`}>
                  {badge.label}
                </span>
              </div>

              {/* Métricas del ciclo */}
              <div className="grid grid-cols-3 gap-2 mb-3">
                <div className="bg-vidrio-relleno rounded-control p-2.5 text-center">
                  <p className="text-textDim text-xs mb-0.5">Cargos</p>
                  <p className="text-danger tabular-nums font-semibold text-xs">
                    {dinero(ciclo.total_cargos)}
                  </p>
                </div>
                <div className="bg-vidrio-relleno rounded-control p-2.5 text-center">
                  <p className="text-textDim text-xs mb-0.5">Pagos</p>
                  <p className="text-success tabular-nums font-semibold text-xs">
                    {dinero(ciclo.total_pagos)}
                  </p>
                </div>
                <div className="bg-vidrio-relleno rounded-control p-2.5 text-center">
                  <p className="text-textDim text-xs mb-0.5">Saldo</p>
                  <p className={`tabular-nums font-semibold text-xs ${ciclo.saldo_final > 0 ? 'text-warning' : 'text-text'}`}>
                    {dinero(ciclo.saldo_final)}
                  </p>
                </div>
              </div>

              {/* Botón ver transacciones */}
              <button
                onClick={() => abrirModal(ciclo)}
                className="w-full py-2 rounded-control bg-accent/10 text-accent text-xs font-medium hover:bg-accent/20 transition-colors inline-flex items-center justify-center gap-1"
              >
                Ver transacciones <IconoChevron direccion="der" size={14} />
              </button>
            </div>
          )
        })}
      </div>

      {/* Hoja de transacciones del ciclo. Antes era un bottom sheet a mano
          (`bg-black/60`, `rounded-t-2xl`, sin Escape ni arrastre ni los
          fallbacks de accesibilidad); ahora usa el primitivo `Hoja`, que trae
          el vidrio, el scrim, Escape, arrastre para cerrar, dvh y el scroll. */}
      {cicloSelId && (
        <Hoja titulo="Transacciones del ciclo" onCerrar={cerrarModal}>
          {cicloSel && (
            <p className="text-textDim text-xs -mt-2 mb-4">
              {formatPeriodo(cicloSel.fecha_inicio, cicloSel.fecha_cierre)}
            </p>
          )}

          {loadingTxns && (
            <p className="text-textDim text-sm text-center py-8">Cargando...</p>
          )}

          {errTxns && <Aviso>{errTxns}</Aviso>}

          {!loadingTxns && txns.length === 0 && !errTxns && (
            <p className="text-textDim text-sm text-center py-8">Sin transacciones en este ciclo</p>
          )}

          <div className="flex flex-col gap-2">
            {txns.map(tx => (
              <div key={tx.id} className="flex justify-between items-center py-2.5 border-b border-perimetro last:border-0">
                <div className="flex-1 min-w-0 mr-3">
                  <p className="text-text text-sm truncate">{tx.descripcion}</p>
                  <p className="text-textDim text-xs">{tx.categoria} · {tx.fecha}</p>
                </div>
                <p className={`tabular-nums text-sm font-semibold flex-shrink-0 ${tx.cantidad < 0 ? 'text-danger' : 'text-success'}`}>
                  {tx.cantidad < 0 ? '−' : '+'}{dinero(montoEnTarjeta(tx))}
                </p>
              </div>
            ))}
          </div>

          {/* Totales del modal */}
          {txns.length > 0 && (
            <div className="border-t border-perimetro pt-3 mt-2 flex flex-col gap-1">
              <div className="flex justify-between">
                <span className="text-textDim text-sm">{txns.length} transacciones</span>
              </div>
              <div className="flex justify-between">
                <span className="text-textDim text-xs">Cargos</span>
                <span className="tabular-nums text-sm text-danger font-semibold">
                  {dinero(cargosModal)}
                </span>
              </div>
              {pagosModal > 0 && (
                <div className="flex justify-between">
                  <span className="text-textDim text-xs">Pagos</span>
                  <span className="tabular-nums text-sm text-success font-semibold">
                    {dinero(pagosModal)}
                  </span>
                </div>
              )}
            </div>
          )}
        </Hoja>
      )}
    </div>
  )
}
