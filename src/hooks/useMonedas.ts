import { useCallback, useMemo } from 'react'
import { useSesion } from '../context/sesion'
import {
  aMonedaBase, MONEDAS_EXTRANJERAS, monedaISO, simboloMoneda, txnsEnMonedaBase, type MonedaCuenta,
} from '../lib/finanzas'

/**
 * Las monedas de las cuentas, curriadas con la sesión: de qué moneda es un
 * movimiento (por su cuenta) y cuánto vale en la moneda del perfil. Lo que
 * SUMA usa `enBase` / `txnsEnBase`; lo que MUESTRA un monto usa `monedaDe`.
 *
 * Un movimiento sin cuenta es de tarjeta, y las tarjetas son en quetzales.
 */
const NOMBRES: Record<string, string> = { GTQ: 'quetzales', USD: 'dólares', EUR: 'euros' }
const UNIDADES: Record<Exclude<MonedaCuenta, 'GTQ'>, string> = { USD: 'US$1', EUR: '€1' }

export function useMonedas() {
  const { monedasCuentas, perfil, tiposCambio } = useSesion()
  const tipoCambioUSD = perfil.tipo_cambio_usd

  const monedaDe = useCallback(
    (cuentaId: string | null | undefined): MonedaCuenta => (cuentaId && monedasCuentas[cuentaId]) || 'GTQ',
    [monedasCuentas],
  )

  return useMemo(() => ({
    tipoCambioUSD,
    monedaDe,
    tiposCambio,
    enBase: (centavos: number, moneda: string | null | undefined) => aMonedaBase(centavos, moneda, tiposCambio),
    txnsEnBase: <T extends { cantidad: number; cuenta_id?: string | null }>(txns: T[]) =>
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
    /** Lo que va junto al nombre de una cuenta en una lista: " (US$)", " (€)", o nada. */
    sufijo: (moneda: MonedaCuenta) => (moneda === 'GTQ' ? '' : ` (${UNIDADES[moneda].slice(0, -1)})`),
    /** Una unidad, para citar un tipo de cambio: "US$1", "€1". */
    unidad: (moneda: MonedaCuenta) => (moneda === 'GTQ' ? '' : UNIDADES[moneda]),
    /**
     * Las monedas que se le pueden poner a una cuenta: la del perfil y las
     * extranjeras que tienen tipo de cambio (el euro, solo con su migración).
     * No repite la del perfil: con el perfil en dólares, "en dólares" sería
     * convertir US$ a US$.
     */
    monedasCuenta: ['GTQ', ...MONEDAS_EXTRANJERAS.filter(m => m !== perfil.moneda && tiposCambio[m] !== undefined)] as MonedaCuenta[],
  }), [tipoCambioUSD, tiposCambio, monedaDe, perfil.moneda, perfil.locale])
}
