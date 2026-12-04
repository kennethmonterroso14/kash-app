import { useState } from 'react'
import Aviso from './Aviso'
import Campo from './Campo'
import Hoja from './Hoja'
import { toCentavos, type MonedaExtranjera } from '../lib/finanzas'
import { IconoAlerta, IconoRecargar } from './iconos'
import { useMoneda } from '../hooks/useMoneda'
import { useSesion } from '../context/sesion'
import { useTipoCambio } from '../hooks/useTipoCambio'
import { useMonedas } from '../hooks/useMonedas'

interface Props {
  /** La moneda cuyo tipo se ve y se cambia. */
  moneda?: MonedaExtranjera
  onCerrar: () => void
}

/** Lo que cambia entre monedas en esta hoja. */
const TEXTOS: Record<MonedaExtranjera, { titulo: string; una: string; usan: string; ejemplo: string }> = {
  USD: { titulo: 'Tipo de cambio del dólar', una: '1 dólar estadounidense', usan: 'cuentas e inversiones', ejemplo: '7.75' },
  EUR: { titulo: 'Tipo de cambio del euro', una: '1 euro', usan: 'cuentas', ejemplo: '8.90' },
}

/**
 * El tipo de cambio de una moneda, a mano o "el de hoy" desde la API. El del
 * dólar es el mismo para las inversiones y las cuentas en dólares (ver
 * `useTipoCambio`), así que se abre desde las dos pantallas.
 */
export default function ModalTipoCambio({ moneda = 'USD', onCerrar }: Props) {
  const fmt = useMoneda()
  const { perfil } = useSesion()
  const { nombre } = useMonedas()
  const textos = TEXTOS[moneda]
  const { centavos, fecha, desactualizado, guardar, consultarAPI } = useTipoCambio(moneda)
  const [valor, setValor] = useState((centavos / 100).toFixed(2))
  const [guardando, setGuardando] = useState(false)
  const [consultando, setConsultando] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const guardarManual = async () => {
    setErr(null)
    const cambio = parseFloat(valor)
    if (isNaN(cambio) || cambio <= 0) return setErr(`Ingresa un tipo de cambio válido (ej: ${textos.ejemplo})`)
    try {
      setGuardando(true)
      await guardar(toCentavos(cambio))   // 7.75 → 775 centavos
      onCerrar()
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Error al actualizar')
    } finally {
      setGuardando(false)
    }
  }

  const desdeAPI = async () => {
    setErr(null)
    setConsultando(true)
    try {
      // `consultarAPI` guarda por dentro, así que acá solo se cierra.
      await consultarAPI()
      onCerrar()
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Error al obtener tipo de cambio')
    } finally {
      setConsultando(false)
    }
  }

  // El estado de la cifra vigente, con icono y no con emoji: el emoji cambia de
  // forma y color según la plataforma, y acá es un indicador, no contenido.
  const estado = !fecha
    ? { aviso: true, texto: 'Sin verificar — confirma el tipo de cambio' }
    : desactualizado
    ? { aviso: true, texto: 'Sin actualizar hace más de 7 días' }
    : { aviso: false, texto: `Actualizado el ${new Date(fecha).toLocaleDateString(perfil.locale, { day: 'numeric', month: 'long' })}` }

  return (
    <Hoja titulo={textos.titulo} onCerrar={onCerrar}>
      <p className="text-textDim text-[13px] -mt-1">
        Convierte tus {textos.usan} en {nombre(moneda)} al total en {nombre('GTQ')}.
      </p>
      {/* La cifra vigente, grande y centrada, como el monto de la hoja de alta. */}
      <div className="text-center py-2">
        <p className="text-textDim text-[13px]">{textos.una}</p>
        <p className="text-text text-[44px] leading-[52px] font-bold tabular-nums tracking-display">{fmt(centavos)}</p>
        <p className={`text-[13px] inline-flex items-center gap-1 ${estado.aviso ? 'text-warning' : 'text-textDim'}`}>
          {estado.aviso && <IconoAlerta size={14} className="shrink-0" />}
          {estado.texto}
        </p>
      </div>

      <div className="flex flex-col gap-3">
        <Campo
          etiqueta="Nuevo tipo de cambio" placeholder={textos.ejemplo} inputMode="decimal"
          value={valor} onChange={e => setValor(e.target.value)}
          clase="tabular-nums"
        />
        {err && <Aviso>{err}</Aviso>}
        <button
          onClick={guardarManual}
          disabled={guardando || consultando}
          className="presionable w-full h-12 rounded-full bg-accent text-bg font-semibold text-[15px] disabled:opacity-50"
        >
          {guardando ? 'Guardando...' : 'Guardar tipo de cambio'}
        </button>
        <button
          onClick={desdeAPI}
          disabled={consultando || guardando}
          className="presionable w-full h-12 rounded-full bg-vidrio-relleno text-accent font-semibold text-[15px] inline-flex items-center justify-center gap-2 disabled:opacity-50"
        >
          <IconoRecargar size={18} className={consultando ? 'animate-spin' : ''} />
          {consultando ? 'Consultando...' : 'Usar el tipo de cambio de hoy'}
        </button>
      </div>
    </Hoja>
  )
}
