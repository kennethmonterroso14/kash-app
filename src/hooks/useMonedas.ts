import { useCallback, useMemo } from 'react'
import { useSesion } from '../context/sesion'
import {
  aMonedaBase, monedaDeMovimiento, monedaISO, simboloMoneda, txnsEnMonedaBase, UNIDAD_MONEDA, type MonedaCuenta,
} from '../lib/finanzas'

/** Lo que hace falta de un movimiento para saber su moneda. */
type Movimiento = { cuenta_id?: string | null; tarjeta_id?: string | null }

/**
 * Las monedas de las cuentas y tarjetas, curriadas con la sesión: de qué
 * moneda es un movimiento y cuánto vale en la moneda del perfil. Lo que SUMA
 * usa `enBase` / `txnsEnBase`; lo que MUESTRA un monto usa `monedaDe`.
 *
 * Un movimiento sin cuenta es de tarjeta y está en la moneda de la tarjeta (el
 * lado en dólares de una bimoneda, en dólares): `monedaDeMovimiento`.
 */
const NOMBRES: Record<string, string> = { GTQ: 'quetzales', USD: 'dólares', EUR: 'euros' }

export function useMonedas() {
  const { monedasCuentas, monedasTarjetas, perfil, tiposCambio, monedasDisponibles } = useSesion()

  const monedaDe = useCallback(
    (t: Movimiento): MonedaCuenta => monedaDeMovimiento(t, monedasCuentas, monedasTarjetas),
    [monedasCuentas, monedasTarjetas],
  )

  return useMemo(() => ({
    monedaDe,
    tiposCambio,
    enBase: (centavos: number, moneda: string | null | undefined) => aMonedaBase(centavos, moneda, tiposCambio),
    txnsEnBase: <T extends { cantidad: number } & Movimiento>(txns: T[]) =>
      txnsEnMonedaBase(txns, monedaDe, tiposCambio),
    /** El símbolo para la etiqueta de un campo de monto en esa moneda ("Q", "US$"…). */
    simbolo: (moneda: MonedaCuenta) => simboloMoneda({ moneda: monedaISO(moneda, perfil.moneda), locale: perfil.locale }),
    /** El código ISO, para exportar: 'GTQ' es la moneda del perfil. */
    iso: (moneda: MonedaCuenta) => monedaISO(moneda, perfil.moneda),
    /** Para el texto: "dólares", "euros", "quetzales", o el código si el perfil es de otra moneda. */
    nombre: (moneda: MonedaCuenta) => {
      const iso = monedaISO(moneda, perfil.moneda)
      return NOMBRES[iso] ?? iso
    },
    /** El mismo nombre para una etiqueta o un segmento: "Dólares", "Quetzales". */
    etiqueta: (moneda: MonedaCuenta) => {
      const iso = monedaISO(moneda, perfil.moneda)
      const n = NOMBRES[iso] ?? iso
      return n.charAt(0).toUpperCase() + n.slice(1)
    },
    /** Lo que va junto al nombre de una cuenta en una lista: " (US$)", " (€)", o nada. */
    sufijo: (moneda: MonedaCuenta) => (moneda === 'GTQ' ? '' : ` (${UNIDAD_MONEDA[moneda].slice(0, -1)})`),
    /** Una unidad, para citar un tipo de cambio: "US$1", "€1". */
    unidad: (moneda: MonedaCuenta) => (moneda === 'GTQ' ? '' : UNIDAD_MONEDA[moneda]),
    /**
     * Las monedas que se le pueden poner a una cuenta: la del perfil y las
     * extranjeras que la base admite (el euro, solo con su migración). No
     * repite la del perfil: con el perfil en dólares, "en dólares" sería
     * convertir US$ a US$.
     */
    monedasCuenta: ['GTQ', ...monedasDisponibles.filter(m => m !== perfil.moneda)] as MonedaCuenta[],
  }), [tiposCambio, monedasDisponibles, monedaDe, perfil.moneda, perfil.locale])
}
