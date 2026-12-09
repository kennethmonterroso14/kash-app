import { useState } from 'react'
import BotonConfirmar from '../../components/BotonConfirmar'
import Aviso from '../../components/Aviso'
import Campo from '../../components/Campo'
import Hoja from '../../components/Hoja'
import Interruptor from '../../components/Interruptor'
import { toCentavos, type TarjetaCredito } from '../../lib/finanzas'
import { useSesion } from '../../context/sesion'
import { useMoneda } from '../../hooks/useMoneda'

// Los colores que el usuario le puede poner a una tarjeta. Son data (se guardan
// en la fila), no decoración: no cambian si cambia el tema.
const COLORES_TC = [
  '#7c6af7', '#4ade80', '#f87171', '#fbbf24',
  '#60a5fa', '#f472b6', '#34d399', '#fb923c',
]

interface Props {
  /** En 'editar' viene la tarjeta; en 'nueva' no. */
  tc?: TarjetaCredito
  onCerrar: () => void
}

/**
 * Alta y edición de una tarjeta. Es UN componente para los dos casos porque el
 * formulario era idéntico y estaba copiado dos veces en la página: 180 líneas
 * duplicadas donde cualquier arreglo había que hacerlo dos veces.
 *
 * El estado del formulario vive acá y se inicializa de `tc`. Antes lo hacían
 * unos helpers `abrirNuevaTC`/`abrirEditarTC` que reseteaban nueve `useState`
 * a mano; al montarse el modal cuando se abre, el reset es el montaje.
 */
export default function ModalTC({ tc, onCerrar }: Props) {
  const { agregarTC, actualizarTC, archivarTC, tarjetasBimoneda, perfil } = useSesion()
  const fmt = useMoneda()
  const editando = !!tc
  // Bimoneda: un saldo aparte en dólares. No se ofrece sin la migración, ni
  // con el perfil en dólares (sería un saldo en dólares al lado de otro).
  const ofrecerDolares = tarjetasBimoneda && perfil.moneda !== 'USD'
  const lado = tc?.dolares ?? null
  const debeDolares = lado ? lado.deuda_actual + lado.deuda_ciclo_anterior : 0

  const [nombre, setNombre] = useState(tc?.nombre ?? '')
  const [banco,  setBanco]  = useState(tc?.banco ?? '')
  const [ult4,   setUlt4]   = useState(tc?.ultimos_4 ?? '')
  const [limite, setLimite] = useState(tc ? (tc.limite_credito / 100).toFixed(2) : '')
  const [cierre, setCierre] = useState(tc ? String(tc.dia_cierre) : '')
  const [pago,   setPago]   = useState(tc ? String(tc.dia_pago) : '')
  const [color,  setColor]  = useState(tc?.color ?? COLORES_TC[0])
  const [dolares, setDolares] = useState(!!lado)
  const [guardando, setGuardando] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  // Si el día de pago cae antes del cierre, el pago es del mes siguiente
  // (ej: cierre 24, pago 21 → ~27 días), así que eso siempre es válido.
  const validarFechas = (cie: number, pag: number): string | null =>
    pag >= cie && pag < cie + 5
      ? 'El día de pago debe ser al menos 5 días después del cierre (o en el mes siguiente)'
      : null

  const guardar = async () => {
    setErr(null)
    const lim = parseFloat(limite)
    const cie = parseInt(cierre)
    const pag = parseInt(pago)
    if (!nombre.trim())                    return setErr('El nombre es requerido')
    if (isNaN(lim) || lim <= 0)            return setErr('El límite debe ser mayor a Q0')
    if (isNaN(cie) || cie < 1 || cie > 31) return setErr('Día de cierre inválido (1-31)')
    if (isNaN(pag) || pag < 1 || pag > 31) return setErr('Día de pago inválido (1-31)')
    const errFecha = validarFechas(cie, pag)
    if (errFecha) return setErr(errFecha)

    const campos = {
      nombre:         nombre.trim(),
      banco:          banco.trim() || undefined,
      ultimos_4:      ult4.replace(/\D/g, '').slice(0, 4) || undefined,
      limite_credito: toCentavos(lim),
      dia_cierre:     cie,
      dia_pago:       pag,
      color,
    }
    try {
      setGuardando(true)
      // Al editar, el saldo en dólares solo se toca si cambió.
      if (tc) await actualizarTC(tc.id, { ...campos, ...(dolares !== !!lado && { dolares }) })
      else    await agregarTC({ ...campos, dolares })
      onCerrar()
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Error al guardar')
    } finally {
      setGuardando(false)
    }
  }

  const archivar = async () => {
    if (!tc) return
    try {
      await archivarTC(tc.id)
      onCerrar()
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Error al archivar')
    }
  }

  return (
    <Hoja titulo={editando ? 'Editar tarjeta' : 'Nueva tarjeta'} onCerrar={onCerrar}>
      <div className="flex flex-col gap-3">
        <Campo
          etiqueta="Nombre" placeholder="ej. Visa BAC Personal"
          value={nombre} onChange={e => setNombre(e.target.value)}
        />
        <Campo
          etiqueta="Banco (opcional)"
          value={banco} onChange={e => setBanco(e.target.value)}
        />
        <Campo
          etiqueta="Últimos 4 dígitos (opcional)"
          value={ult4} onChange={e => setUlt4(e.target.value.replace(/\D/g, '').slice(0, 4))}
          inputMode="numeric" maxLength={4}
          clase="tabular-nums"
        />
        <Campo
          etiqueta="Límite de crédito (Q)" placeholder="0.00" inputMode="decimal"
          value={limite} onChange={e => setLimite(e.target.value)}
          clase="tabular-nums"
          pista={dolares ? 'Uno solo: lo que debes en dólares también lo consume.' : undefined}
        />
        <div className="grid grid-cols-2 gap-3">
          <Campo
            etiqueta="Día de cierre" inputMode="numeric"
            value={cierre} onChange={e => setCierre(e.target.value)}
            clase="tabular-nums"
          />
          <Campo
            etiqueta="Día de pago" inputMode="numeric"
            value={pago} onChange={e => setPago(e.target.value)}
            clase="tabular-nums"
          />
        </div>

        {ofrecerDolares && (
          <div className="bg-vidrio-relleno rounded-control p-3">
            <div className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-text text-[15px] font-semibold">Cobra también en dólares</p>
                <p className="text-textDim text-[13px] mt-0.5">
                  Tarjeta bimoneda: lo que compres en dólares va a un saldo aparte, con el mismo límite y las mismas fechas.
                </p>
              </div>
              <Interruptor
                etiqueta="Cobra también en dólares"
                activo={dolares}
                // Con deuda en dólares no se apaga: quedaría fuera de la app.
                disabled={dolares && debeDolares > 0}
                onCambiar={setDolares}
              />
            </div>
            {dolares && debeDolares > 0 && (
              <p className="text-textDim text-[13px] mt-2">
                Debe <span className="tabular-nums">{fmt(debeDolares, 'USD')}</span> en dólares: se puede apagar cuando esté pagado.
              </p>
            )}
          </div>
        )}

        <div>
          <p className="text-textDim text-xs mb-2 tracking-micro">Color de la tarjeta</p>
          <div className="flex gap-2 flex-wrap">
            {COLORES_TC.map(c => (
              <button
                key={c}
                onClick={() => setColor(c)}
                aria-label={`Color ${c}`}
                className={`presionable w-8 h-8 rounded-full border-2 ${color === c ? 'border-text scale-110' : 'border-transparent'}`}
                style={{ background: c }}
              />
            ))}
          </div>
        </div>

        {err && <Aviso>{err}</Aviso>}
        <button
          onClick={guardar}
          disabled={guardando}
          className="presionable w-full h-12 rounded-full bg-accent text-bg font-semibold text-sm disabled:opacity-50 mt-2"
        >
          {guardando ? 'Guardando...' : editando ? 'Guardar cambios' : 'Agregar tarjeta'}
        </button>
        {editando && (
          <BotonConfirmar
            variante="bloque"
            accion="Archivar tarjeta"
            confirmacion="Confirmar archivado de la tarjeta"
            etiqueta="Archivar tarjeta"
            etiquetaArmada="¿Confirmar archivado? Los movimientos se conservan"
            disabled={guardando}
            onConfirmar={() => void archivar()}
          />
        )}
      </div>
    </Hoja>
  )
}
