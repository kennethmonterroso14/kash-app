import { useState } from 'react'
import ModalTipoCambio from './ModalTipoCambio'
import { IconoAlerta } from './iconos'
import { useMoneda } from '../hooks/useMoneda'
import { useTipoCambio } from '../hooks/useTipoCambio'
import type { MonedaExtranjera } from '../lib/finanzas'

/**
 * La cápsula "Q7.75 / USD" que abre la hoja del tipo de cambio de esa moneda.
 * En ámbar si tiene más de 7 días sin actualizar o nunca se verificó: con ese
 * número se convierte el patrimonio, y uno viejo lo infla o lo achica sin avisar.
 */
export default function BotonTipoCambio({ moneda = 'USD', clase = '' }: { moneda?: MonedaExtranjera; clase?: string }) {
  const fmt = useMoneda()
  const { centavos, desactualizado } = useTipoCambio(moneda)
  const [abierta, setAbierta] = useState(false)

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierta(true)}
        aria-label={`Tipo de cambio: ${fmt(centavos)} por ${moneda === 'USD' ? 'dólar' : 'euro'}${desactualizado ? ', desactualizado' : ''}`}
        className={`presionable h-11 px-4 rounded-full text-[15px] font-semibold tabular-nums inline-flex items-center gap-1.5 whitespace-nowrap ${
          desactualizado ? 'bg-warning/15 text-warning' : 'vidrio-chip text-text'
        } ${clase}`}
      >
        {desactualizado && <IconoAlerta size={16} />}
        {fmt(centavos)} / {moneda}
      </button>
      {abierta && <ModalTipoCambio moneda={moneda} onCerrar={() => setAbierta(false)} />}
    </>
  )
}
