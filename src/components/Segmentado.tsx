interface Props<T extends string> {
  opciones: { id: T; etiqueta: string }[]
  valor: T
  onCambiar: (id: T) => void
  /** Nombre accesible del grupo: "Moneda de la cuenta", "Qué saldo pagar". */
  etiqueta: string
}

/**
 * El control segmentado de iOS, para elegir una entre pocas opciones (la
 * moneda de una cuenta, qué saldo de una tarjeta bimoneda): un `radiogroup`,
 * así que un lector de pantalla dice cuál está elegida. La pista es el relleno
 * translúcido de los controles y el segmento elegido, el material de segmento.
 */
export default function Segmentado<T extends string>({ opciones, valor, onCambiar, etiqueta }: Props<T>) {
  return (
    <div role="radiogroup" aria-label={etiqueta} className="flex gap-1 bg-vidrio-relleno rounded-full p-1">
      {opciones.map(o => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={valor === o.id}
          onClick={() => onCambiar(o.id)}
          className={`flex-1 h-9 rounded-full text-[14px] transition-colors duration-rapida ${
            valor === o.id ? 'bg-vidrio-segmento shadow-chip text-text font-semibold' : 'text-textDim font-medium'
          }`}
        >
          {o.etiqueta}
        </button>
      ))}
    </div>
  )
}
