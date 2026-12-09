import { useState } from 'react'
import Aviso from '../../components/Aviso'
import Campo from '../../components/Campo'
import Hoja from '../../components/Hoja'
import Segmentado from '../../components/Segmentado'
import { convertirMoneda, toCentavos, type MonedaCuenta, type TarjetaCredito } from '../../lib/finanzas'
import { useSesion } from '../../context/sesion'
import { useMoneda } from '../../hooks/useMoneda'
import { useFechas } from '../../hooks/useFechas'
import { useMonedas } from '../../hooks/useMonedas'

interface Props {
  tc: TarjetaCredito
  onCerrar: () => void
}

/**
 * Un pago (`pago_tc`): debita la cuenta Y baja la deuda vía el trigger, que
 * reparte el monto entre el ciclo anterior y el actual y persiste ese reparto.
 *
 * En una bimoneda se elige qué saldo se paga. Y se paga desde cualquier
 * cuenta: si es de otra moneda que el saldo, el banco convirtió, así que se
 * anota lo que se debitó de la cuenta (sugerido con el tipo de cambio de la
 * app) además de lo que bajó la deuda.
 */
export default function ModalPago({ tc, onCerrar }: Props) {
  const { cuentas, registrarPago, tarjetasBimoneda } = useSesion()
  const fmt = useMoneda()
  const fechas = useFechas()
  const { nombre: nombreMoneda, iso, simbolo, sufijo, unidad, tiposCambio } = useMonedas()

  const [saldo, setSaldo] = useState<MonedaCuenta>('GTQ')
  const fila = saldo === 'USD' && tc.dolares ? tc.dolares : tc

  // Sin la migración de las bimoneda la base no sabe pagar entre monedas:
  // como antes, solo cuentas en la moneda del saldo.
  const cuentasPago = tarjetasBimoneda ? cuentas : cuentas.filter(c => iso(c.moneda) === iso(saldo))
  const hayEnOtraMoneda = cuentasPago.length < cuentas.length
  // La cuenta que se propone: la primera en la moneda del saldo, que no
  // necesita conversión; si no hay ninguna, la primera.
  const cuentaPara = (m: MonedaCuenta) =>
    (cuentasPago.find(c => iso(c.moneda) === iso(m)) ?? cuentasPago[0])?.id ?? ''

  // Se propone la deuda vencida, que es lo que hay que pagar para no generar
  // intereses. Antes esto lo hacía un helper de reset antes de abrir el modal.
  const [monto,  setMonto]  = useState((tc.deuda_ciclo_anterior / 100).toFixed(2))
  const [cuenta, setCuenta] = useState(() => cuentaPara('GTQ'))
  // Lo que salió de una cuenta en otra moneda. Vacío = la sugerencia visible.
  const [debitado, setDebitado] = useState('')
  const [fecha,  setFecha]  = useState(fechas.hoy())
  const [guardando, setGuardando] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const monedaCuenta = cuentas.find(c => c.id === cuenta)?.moneda ?? 'GTQ'
  const entreMonedas = !!cuenta && iso(monedaCuenta) !== iso(saldo)
  const montoNum = parseFloat(monto)
  const sugerido = entreMonedas && montoNum > 0
    ? convertirMoneda(toCentavos(montoNum), saldo, monedaCuenta, tiposCambio)
    : null
  const tiposUsados = [saldo, monedaCuenta].filter(m => m !== 'GTQ')
    .map(m => `${fmt(tiposCambio[m] ?? 0)} por ${unidad(m)}`)

  const cambiarSaldo = (m: MonedaCuenta) => {
    setSaldo(m)
    const otra = m === 'USD' && tc.dolares ? tc.dolares : tc
    setMonto((otra.deuda_ciclo_anterior / 100).toFixed(2))
    setCuenta(cuentaPara(m))
    setDebitado('')
  }

  const registrar = async () => {
    setErr(null)
    if (isNaN(montoNum) || montoNum <= 0) return setErr('El monto debe ser mayor a 0')
    if (!cuenta)                          return setErr('Selecciona una cuenta')
    let montoCuenta: number | undefined
    if (entreMonedas) {
      const d = debitado.trim() === '' ? null : parseFloat(debitado)
      if (d !== null && (isNaN(d) || d <= 0)) return setErr('Ingresa lo que se debitó, mayor a 0')
      montoCuenta = d === null ? sugerido ?? undefined : toCentavos(d)
      if (!montoCuenta) return setErr('Ingresa lo que se debitó de la cuenta')
    }
    try {
      setGuardando(true)
      await registrarPago({
        tarjeta_id: tc.id, moneda: saldo, monto: toCentavos(montoNum), cuenta_id: cuenta, montoCuenta, fecha,
      })
      onCerrar()
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Error al registrar')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Hoja titulo={`Pagar — ${tc.nombre}`} onCerrar={onCerrar}>
      {tc.dolares && (
        <Segmentado
          opciones={(['GTQ', 'USD'] as const).map(id => ({ id, etiqueta: `Saldo en ${nombreMoneda(id)}` }))}
          valor={saldo} onCambiar={cambiarSaldo} etiqueta="Qué saldo pagar"
        />
      )}
      <div className="bg-vidrio-relleno rounded-control p-3 space-y-1.5">
        <div className="flex justify-between text-xs">
          <span className="text-textDim">Deuda vencida (pagar ya)</span>
          <span className={`tabular-nums ${fila.deuda_ciclo_anterior > 0 ? 'text-danger' : 'text-textDim'}`}>
            {fmt(fila.deuda_ciclo_anterior, saldo)}
          </span>
        </div>
        <div className="flex justify-between text-xs">
          <span className="text-textDim">Deuda ciclo actual</span>
          <span className="text-text tabular-nums">{fmt(fila.deuda_actual, saldo)}</span>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <Campo
          etiqueta={`Monto a pagar (${simbolo(saldo)})`}
          placeholder="0.00" inputMode="decimal"
          value={monto} onChange={e => setMonto(e.target.value)}
          clase="tabular-nums"
        />
        <Campo
          etiqueta="Cuenta de cargo" tipo="select"
          value={cuenta} onChange={e => { setCuenta(e.target.value); setDebitado('') }}
          pista={hayEnOtraMoneda
            ? `Las cuentas en otra moneda no aparecen: este saldo es en ${nombreMoneda(saldo)}. Pasa primero el dinero a una cuenta en ${nombreMoneda(saldo)} con una transferencia.`
            : undefined}
        >
          {cuentasPago.length === 0 && <option value="">Sin cuentas en {nombreMoneda(saldo)}</option>}
          {cuentasPago.map(c => (
            <option key={c.id} value={c.id}>{c.nombre}{sufijo(c.moneda)} — {fmt(c.saldo, c.moneda)}</option>
          ))}
        </Campo>
        {entreMonedas && (
          <Campo
            etiqueta={`Se debita (${simbolo(monedaCuenta)})`}
            tipo="number" step="0.01" min="0.01" inputMode="decimal"
            placeholder={sugerido !== null ? (sugerido / 100).toFixed(2) : '0.00'}
            value={debitado} onChange={e => setDebitado(e.target.value)}
            clase="tabular-nums"
            pista={`Lo que sale de la cuenta, en ${nombreMoneda(monedaCuenta)}: el banco convierte. Sugerido con ${tiposUsados.join(' y ')}; si tu banco usó otro, escribe lo que se debitó.`}
          />
        )}
        <Campo
          etiqueta="Fecha" tipo="date"
          value={fecha} onChange={e => setFecha(e.target.value)}
        />
        {err && <Aviso>{err}</Aviso>}
        <button
          onClick={registrar}
          disabled={guardando}
          className="presionable w-full h-12 rounded-full bg-accent text-bg font-semibold text-sm disabled:opacity-50"
        >
          {guardando ? 'Registrando...' : `Registrar pago${tc.dolares ? ` en ${nombreMoneda(saldo)}` : ''}`}
        </button>
      </div>
    </Hoja>
  )
}
