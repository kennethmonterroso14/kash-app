# Diseño: cuentas en euros

**Pedido:** poder agregar cuentas en euros, igual que las de dólares
(`2026-10-14-cuentas-en-dolares-design.md`): al crearlas o editándolas, sumadas al total del
Resumen con su tipo de cambio, que se actualiza desde la API o a mano.

## Modelo

- `cuentas.moneda` admite `'EUR'` además de `'GTQ'` (la moneda del perfil) y `'USD'`. El check se
  **reemplaza**, no se agrega: correr el esquema sobre una base con el check anterior lo amplía.
- **Un tipo de cambio por moneda extranjera**, en el perfil, junto al del dólar:
  `tipo_cambio_eur` (centavos de la moneda del perfil por €1, `check > 0`) y
  `tipo_cambio_eur_actualizado_at`. Columnas y no una tabla: es el patrón de `tipo_cambio_usd`, y
  una tercera moneda sería otra pareja de columnas. El default (Q8.90) queda **sin verificar**
  (fecha nula), así que la cápsula sale en ámbar hasta que la persona lo confirme.
- En el cliente los tipos son un mapa, `TiposCambio` (`{ USD: 775, EUR: 890, GTQ: 100 }`): la
  moneda del perfil vale 100, o sea no se convierte. `aMonedaBase`, `convertirMoneda`,
  `calcTotalCuentas` y `txnsEnMonedaBase` reciben el mapa en lugar de un número. Entre dos monedas
  extranjeras se pasa por la del perfil con **un solo redondeo**: `round(c × tasa(de) / tasa(a))`.
  Lo arma `tiposCambioDe(perfil)`. Si la base admite euros lo dice aparte `monedasDisponibles`.
- `monedaISO`: `'GTQ'` (o nada) es la moneda del perfil; cualquier otra es ella misma.
- **Las inversiones siguen en quetzales o dólares**: no se pidió, y su conversión usa
  `usdToGTQ`, que no cambia.

## Qué cambia

| Lugar | Cambio |
|---|---|
| Hoja de cuenta | Quetzales · Dólares · Euros. No repite la moneda del perfil (con el perfil en dólares no hay "Dólares"), y Euros solo si la base tiene la migración |
| Tipo de cambio | `useTipoCambio(moneda)`, la hoja y la cápsula reciben la moneda. Cuentas muestra una cápsula por moneda extranjera en uso; Inversiones, la del dólar. "Usar el tipo de cambio de hoy" pide la tabla del dólar y calcula `rates[perfil] / rates[EUR]` |
| Cuentas y Resumen | "Incluye $1,250.00 en dólares y €300.00 en euros (≈ Q…)"; el pie del Resumen da cada tipo usado |
| Transferencias | Cualquier par de monedas; "Llega" sugerido con los tipos de la app, que la pista cita |
| Pago de tarjeta | Solo cuentas en la moneda del perfil (antes: "no en dólares") |
| Listas de cuentas | "(US$)" o "(€)" junto al nombre |
| Apple Pay | El RPC convierte también euros, y entre dólares y euros, con la misma fórmula |
| Conector MCP | `moneda: "EUR"` al crear o editar; los tipos de cambio en uso en `obtener_contexto`; el resumen del mes los cita |

## Sin la migración

El perfil se relee sin las columnas del euro (como `acento`): `monedasDisponibles` deja fuera
`EUR` y la hoja no ofrece euros. El conector hace lo mismo y responde que las cuentas en euros no
están disponibles.

## Plan

- [x] `finanzas.ts`: `TiposCambio`, `tiposCambioDe`, conversiones con el mapa, `comoMonedaCuenta`;
      tests.
- [x] Migración `20261204000000_cuentas_euros.sql` + schema + `supabase/tests/cuentas_euros.sql`.
- [x] Sesión: perfil con el euro (relee sin sus columnas), `tiposCambio`, `useMonedas`,
      `useCuentas`; tests.
- [x] Tipo de cambio por moneda: `useTipoCambio(moneda)`, `ModalTipoCambio`, `BotonTipoCambio`.
- [x] Pantallas: Cuentas, Resumen, hoja de cuenta, transferencias, pago de tarjeta, listas.
- [x] Conector MCP y tests.
- [x] CLAUDE.md, MCP.md, APPLE_PAY.md, privacidad.

## Decisiones tomadas al implementar

- **El euro tiene tipo por defecto en el perfil, como el dólar**, y "la base admite euros" va
  aparte, en `monedasDisponibles`. La primera versión usaba un tipo nulo para decir "sin la
  migración", y las capturas lo hicieron caer: si las cuentas llegaban antes que el perfil, una
  cuenta en euros no tenía tipo y el total lanzaba en render. Un test del provider lo cubre.
- **`Hoja` se monta en `<body>`.** La cápsula del tipo de cambio vive dentro de la tarjeta de
  vidrio de Cuentas, y un `backdrop-filter` vuelve a la tarjeta el bloque contenedor de lo `fixed`:
  la hoja se abría encajada y cortada. Ya pasaba con la del dólar (PR #17).
- **`obtener_contexto` da `tipos_cambio` por moneda** (`{ USD: { valor, texto } }`) en lugar de
  `tipo_cambio_usd` / `tipo_cambio_texto`: con dos monedas, el par suelto no escala.
- **La migración se prueba sobre el estado de producción**: el test deja el check sin euros y el
  perfil sin sus columnas antes de correrla, porque el esquema nuevo ya los trae y no probaría que
  los amplía.

