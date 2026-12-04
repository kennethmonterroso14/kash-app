import { useCallback, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useSesion, type Perfil } from '../context/sesion'
import { estaDesactualizado } from '../lib/tipoCambio'
import type { MonedaExtranjera } from '../lib/finanzas'

/** Dónde guarda el perfil el tipo de cada moneda y cuándo se actualizó. */
const COLUMNAS = {
  USD: { valor: 'tipo_cambio_usd', fecha: 'tipo_cambio_actualizado_at' },
  EUR: { valor: 'tipo_cambio_eur', fecha: 'tipo_cambio_eur_actualizado_at' },
} as const satisfies Record<MonedaExtranjera, { valor: keyof Perfil; fecha: keyof Perfil }>

/**
 * El tipo de cambio de una moneda extranjera: centavos de la moneda del perfil
 * por una unidad (USD 775 = Q7.75 por US$1). Hay uno por moneda en el perfil
 * (`tipo_cambio_usd`, `tipo_cambio_eur`), y es EL de toda la app: convierte las
 * cuentas en esa moneda —y las inversiones en dólares—, así que cambiarlo
 * mueve el patrimonio del Resumen.
 *
 * El perfil es del contexto de sesión: guardar invalida ese slice y todas las
 * cifras convertidas se recalculan.
 */
export function useTipoCambio(moneda: MonedaExtranjera = 'USD') {
  const { userId, perfil, error, refrescar } = useSesion()
  const columnas = COLUMNAS[moneda]
  // El del euro es null solo sin su migración, y entonces no hay cuentas en
  // euros que lo pidan.
  const centavos = perfil[columnas.valor] ?? 0
  // Si el perfil no cargó, la fecha queda en null y la UI lo marca "sin
  // verificar" en lugar de presentar el default como vigente.
  const fecha = error.perfil ? null : perfil[columnas.fecha]
  // El reloj se lee una vez, al montar: leerlo en cada render lo vuelve impuro.
  const [montadoEn] = useState(() => Date.now())
  const desactualizado = estaDesactualizado(fecha, montadoEn)

  /** Guarda el tipo de cambio a mano. `centavos` > 0 (775 = Q7.75). */
  const guardar = useCallback(async (nuevo: number) => {
    if (!Number.isInteger(nuevo) || nuevo <= 0) throw new Error('El tipo de cambio debe ser mayor a 0')
    const { error: e } = await supabase
      .from('profiles')
      .update({ [columnas.valor]: nuevo, [columnas.fecha]: new Date().toISOString() })
      .eq('user_id', userId)
    if (e) throw new Error('No se pudo guardar el tipo de cambio. Revisa tu conexión e intenta de nuevo.')
    await refrescar.perfil()
  }, [userId, refrescar, columnas])

  /**
   * "Usar el tipo de cambio de hoy": la tabla del dólar de exchangerate-api.com
   * (sin clave, sin mandar ningún dato del usuario; ver la política de
   * privacidad) da cuánto vale US$1 en cada moneda, así que el de otra moneda
   * sale de dividir: Q por €1 = (Q por US$1) / (€ por US$1). Solo corre
   * cuando la persona toca el botón.
   */
  const consultarAPI = useCallback(async (): Promise<number> => {
    const res = await fetch('https://api.exchangerate-api.com/v4/latest/USD')
    if (!res.ok) throw new Error('No se pudo consultar el tipo de cambio de hoy. Intenta más tarde o ponlo a mano.')
    const json = await res.json() as { rates?: Record<string, number> }
    const delPerfil = json.rates?.[perfil.moneda]
    const deLaMoneda = moneda === 'USD' ? 1 : json.rates?.[moneda]
    if (!delPerfil || delPerfil <= 0 || !deLaMoneda || deLaMoneda <= 0) {
      throw new Error(`La consulta no trajo el tipo de cambio de ${moneda} a ${perfil.moneda}. Ponlo a mano.`)
    }
    const centavosHoy = Math.round(delPerfil / deLaMoneda * 100)
    await guardar(centavosHoy)
    return centavosHoy
  }, [guardar, perfil.moneda, moneda])

  return { moneda, centavos, fecha, desactualizado, guardar, consultarAPI }
}
