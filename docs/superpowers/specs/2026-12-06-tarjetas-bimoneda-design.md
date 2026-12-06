# Diseño: tarjetas bimoneda

**Pedido:** "Mi tarjeta me cobra en dólares o en quetzales según lo que haya gastado, pero en la
app no puedo registrar los gastos en dólares para la tarjeta." El banco muestra dos saldos (Q14.45
y $0.00) y una compra en tránsito de −$15.00.

Una tarjeta bimoneda lleva dos saldos: lo que se compra en quetzales va al de quetzales y lo que se
compra en dólares (o en otra moneda extranjera) al de dólares. Comparten el límite y las fechas de
corte y de pago, y cada saldo se paga por separado, en su moneda o en quetzales (el banco convierte).

## Modelo

- **El saldo en dólares es otra fila de `tarjetas_credito`**: el *lado en dólares*, con
  `moneda = 'USD'` y `tarjeta_principal_id` apuntando a la tarjeta. Cada lado es una tarjeta con
  sus dos buckets de deuda en su moneda, así que el trigger de deuda, los ciclos,
  `deuda_tc_derivada`, `reconciliar_deuda_tc` y `verificar_reparto_tc` siguen valiendo **sin
  cambios** para cada lado.
  - Se descartó guardar dos buckets más en la misma fila (`deuda_actual_usd`, …): obligaba a
    cambiar la elección de bucket del trigger, `cerrar_ciclo_tc`, la derivación, la verificación y
    `ciclos_tc`, que es justo el código que RESTRUCTURE §2.1 pide no tocar sin comparar.
- **El lado copia de su principal** nombre, banco, últimos 4, límite, días de cierre y de pago y
  color (trigger `BEFORE` en la fila del lado), y una edición de la principal se propaga
  (`AFTER UPDATE`). Archivar la principal archiva el lado. Un lado cuelga de una principal **del
  mismo usuario** que no es a su vez un lado, hay uno por moneda, y ni `tarjeta_principal_id` ni
  `moneda` cambian después del alta (cambiar la moneda reetiquetaría la deuda).
- **Un solo límite, compartido**, como en las bimoneda de BAC o BI: disponible = límite − ciclo
  actual en quetzales − ciclo actual en dólares convertido con el tipo de cambio de la app. El
  `limite_credito` de un lado es la copia del de su principal (en la moneda de la principal) y no
  se usa.
- **Cerrar el ciclo cierra los dos lados**: el banco corta el mismo día. `cerrar_ciclo_tc` cierra
  primero los lados activos de la tarjeta, en la misma transacción.
- **Un movimiento de tarjeta está en la moneda de su tarjeta.** La regla de la app pasa a ser: la
  moneda de un movimiento es la de su cuenta; uno sin cuenta, la de su tarjeta
  (`monedaDeMovimiento`). Así el Resumen, los presupuestos, el gráfico de 6 meses y el conector
  convierten un cargo en dólares igual que un gasto de una cuenta en dólares.
- **Pagar entre monedas: `transacciones.cantidad_tarjeta`.** Un `pago_tc` debita la cuenta con
  `cantidad` (moneda de la cuenta) y, si la tarjeta es de otra moneda, baja la deuda con
  `cantidad_tarjeta` (moneda de la tarjeta): el banco convirtió. Sirve para pagar el saldo en
  dólares con quetzales y, de paso, cualquier tarjeta desde una cuenta en otra moneda (hoy la hoja
  de pago las esconde). El trigger de deuda, la derivación y la verificación usan
  `coalesce(cantidad_tarjeta, cantidad)`; el saldo de la cuenta sigue con `cantidad`. Un trigger
  nuevo rechaza un pago entre monedas sin `cantidad_tarjeta` (bajaría US$775 de deuda con Q775) y
  uno con `cantidad_tarjeta` entre la misma moneda.

## Qué cambia

| Lugar | Cambio |
|---|---|
| Hoja de tarjeta | "Cobra también en dólares". No se ofrece con el perfil en dólares ni sin la migración. Apagarlo con saldo en dólares se rechaza; sin saldo, el lado se archiva (o se borra si nunca tuvo movimientos), y prenderlo de nuevo lo reactiva |
| Tarjeta (Wallet) | El disponible es el compartido; el ciclo actual y lo pendiente de pago, en cada moneda |
| Cargo | Quetzales · Dólares |
| Pago | Qué saldo pagar y desde cualquier cuenta: si la cuenta es de otra moneda, "Se debita" sugerido con el tipo de cambio de la app, editable |
| Cerrar ciclo | Los cargos del ciclo en cada moneda; cierra los dos |
| Estados de cuenta | Quetzales · Dólares |
| + (Cargo TC) | Una tarjeta bimoneda aparece dos veces: "Visa" y "Visa (US$)" |
| Alertas y próximo pago | Lo pendiente en cada moneda ("Q500.00 + US$15.00") |
| Resumen | La deuda total, el disponible real y el patrimonio neto convierten el lado en dólares |
| Movimientos | Un cargo en dólares se muestra en dólares y suma convertido |
| Apple Pay | Un pago en dólares o en euros a una tarjeta bimoneda va a su lado en dólares (en euros, convertido a dólares); en quetzales o sin símbolo, a la principal. Una moneda sin tipo de cambio (lempiras) sigue yendo tal cual a la principal: mandarla al lado la registraría como dólares |
| Conector MCP | `listar_movimientos` y `resumen_mes` toman la moneda de la tarjeta. Sigue sin escribir en tarjetas |

## Sin la migración

La app relee las tarjetas sin `tarjeta_principal_id` (como `cuentas.moneda`): todas son
principales, no se ofrece "Cobra también en dólares" y el pago solo ofrece cuentas en la moneda de
la tarjeta, como hasta ahora. El historial de ciclos relee sin `cantidad_tarjeta`.

## Plan

- [x] `finanzas.ts`: lados, `monedaDeMovimiento`, resumen, deudas, alertas y próximo pago con el
      lado; tests.
- [x] Migración `20261206000000_tarjetas_bimoneda.sql` + schema + `supabase/tests/tarjetas_bimoneda.sql`.
- [x] Sesión: `useTarjetas` (lados; cargo, pago, alta, edición y baja con moneda), resumen y deuda
      en el provider con los tipos de cambio, `monedasTarjetas`, `monedaDe(movimiento)`; tests.
- [x] Pantallas.
- [x] Conector MCP y tests.
- [x] CLAUDE.md, APPLE_PAY.md, MCP.md.

## Decisiones tomadas al implementar

- **El lado se copia en un trigger `BEFORE` de su propia fila**, en cada alta o edición, y no solo
  cuando se edita la tarjeta: ningún cliente puede dejarlo con otras fechas, y el cierre y Apple Pay
  abren sus ciclos con ellas. Editar la tarjeta toca al lado solo si cambió algo compartido: los
  movimientos actualizan la deuda de la tarjeta todo el tiempo y eso no reescribe al lado (el test
  lo verifica con el `ctid`).
- **`cerrar_ciclo_tc` cierra los lados antes de su "nada que cerrar"**: en un mes con compras solo
  en dólares el lado en quetzales no tiene nada y el de dólares igual tiene que cerrar. Bloquea la
  tarjeta primero, el mismo orden que una edición que se propaga.
- **Apple Pay solo manda al lado las monedas con tipo de cambio** (dólares y euros): unas lempiras
  en el lado quedarían registradas como dólares.
- **Una alerta por tarjeta**, con lo vencido de los dos saldos: es un solo día de pago.
- **El resumen y la deuda de las tarjetas los calcula el provider**, que tiene los tipos de cambio;
  `useTarjetas` no puede leerlos (lo monta el provider).
- **La hoja de pago propone la primera cuenta en la moneda del saldo**, y "Se debita" funciona como
  "Llega" en una transferencia: sugerido con el tipo de la app, editable.
- **`Segmentado`** salió de la hoja de cuenta: con cargo, pago e historial eran cuatro copias.
- El test de SQL pone `created_at` en `clock_timestamp()` dentro de su transacción: con `now()`
  todos los movimientos comparten instante y la derivación los ordenaría por id.
