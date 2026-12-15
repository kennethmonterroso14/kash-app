# Pagos con Apple Pay que se registran solos

Cada pago con Apple Pay en tienda se registra en Vorta sin tocar nada, vía la automatización
**Transacción** de la app Atajos (iOS 17+). Diseño: `docs/superpowers/specs/2026-09-25-apple-pay-atajo-design.md`.

## Cómo funciona

```
Pago con Apple Pay ─▶ Atajos "Transacción" ─POST /api/atajo
    { "clave": "vorta_…", "monto": "Q45.00", "comercio": "Super La Torre", "tarjeta": "Visa BI" }
/api/atajo ─ sha256(clave), importe → centavos ─▶ rpc registrar_pago_atajo (rol anon)
◀── texto: "Vorta ✓ Q45.00 · BAC Débito. Abre Vorta para elegir la categoría."
```

**La categoría la elige la persona.** El pago se registra al instante (saldo y deuda al día) con la
categoría aprendida del comercio como sugerencia, y queda en `pagos_por_categorizar`. Un aviso
global del Layout (`PagosPorCategorizar`) abre una hoja para confirmarla o cambiarla, pago por pago;
`categorizar_pago()` (§14) cambia solo la categoría sin tocar el reparto de deuda.

- `api/atajo.ts` — handler de Vercel; lógica en `api/_lib/atajo.ts` (lee la clave del cuerpo —
  lo que enseña la app, un campo más del JSON — o de un `Authorization: Bearer`, entiende el importe en cualquier idioma, arma el texto de respuesta). Tests en
  `api/_lib/atajo.test.ts`.
- `registrar_pago_atajo` (`schema.sql` §13) — `security definer`, ejecutable solo por `anon`.
  Resuelve la persona por el hash de la clave y registra UN gasto: a una cuenta (`gasto`) o a una
  tarjeta de crédito (`gasto_tc` en el ciclo abierto, que abre si falta). Categoría aprendida del
  último gasto con el mismo comercio; un reintento en 2 minutos no duplica. Tests en
  `supabase/tests/atajo_apple_pay.sql`.
- **Moneda.** `leerMonedaImporte` saca la moneda del texto ("US$20.00" → USD, "15,00 €" → EUR,
  "Q45.00" → GTQ, "L45.00" → HNL; "$20.00" → `'$'`) y el RPC la recibe en `p_moneda`. Si es el
  dólar, el euro o la moneda del perfil y no coincide con la de la cuenta o tarjeta destino, convierte
  con los tipos del perfil (`tipo_cambio_usd`, `tipo_cambio_eur`; entre dólares y euros, con un solo
  redondeo) y la respuesta trae lo pagado (`$20.00 → Q155.00`). Un "$" a secas son dólares, salvo
  en un perfil en pesos (MXN, DOP). Otra moneda (un pago en lempiras) se registra tal cual y la
  notificación avisa. Sin la migración `20261014000000_cuentas_moneda.sql`, `api/atajo.ts` cae a la
  versión de 4 parámetros (sin conversión). Tests en `supabase/tests/cuentas_moneda.sql` y
  `cuentas_euros.sql`.
- **Tarjetas bimoneda.** Lo pagado en dólares o en euros con una tarjeta que lleva saldo en
  dólares va a ese saldo (su lado en dólares; en euros, convertido a dólares), como lo cobra el
  banco. En la moneda del perfil o sin símbolo, a la tarjeta; y una moneda sin tipo de cambio
  (lempiras) también, tal cual: en el lado quedaría como dólares. La tarjeta de Wallet se asigna
  una sola vez, a la tarjeta. Tests en `supabase/tests/tarjetas_bimoneda.sql`.
- `atajo_claves` guarda solo el SHA-256 de la clave (una por persona); la clave se genera en el
  navegador (`lib/claveAtajo.ts`) y se muestra una vez. `atajo_tarjetas` mapea el nombre de Wallet
  a su destino; una tarjeta desconocida se agrega sola "sin asignar" y ese pago no se registra.
- **Sin service role.** La función llama con la clave pública; la autorización es el hash.

## Para la persona

Ajustes → Apple Pay: crear la clave, asignar cada tarjeta de Wallet y seguir los pasos para armar
la automatización. Solo pagos con Apple Pay en tienda (iPhone o Watch): la tarjeta física y
muchas compras en línea no disparan la automatización. Se configura en cada iPhone.

### Si algo falla

Lo que se vio al configurarlo en un iPhone real:

- **"Se perdió la conexión de red" (The network connection was lost) en la acción "Obtener contenido
  de URL".** Casi siempre es una fila vacía en **Encabezados (Headers)**: iOS manda un encabezado sin
  nombre y la conexión se corta antes de que `/api/atajo` responda, así que parece un problema de red.
  Hay que borrar la fila con el botón rojo. Con los pasos de la app, Encabezados va vacío: la clave
  viaja en el cuerpo. Si ya está vacío y solo falla en un WiFi, probablemente esa red bloquea el
  dominio: probar con datos móviles.
- **"Permitir que «Transacción» se conecte a …" (Allow … to connect).** iOS lo pregunta la primera vez
  que el atajo llama a la URL: hay que tocar **Permitir**.
- **Los campos quedan como "Entrada del atajo" (Shortcut Input)** y el menú de la variable ofrece datos
  de archivo (tamaño, ruta…). Hay que tocar **Tipo (Type)**, elegir **Transacción
  (Transaction)**, casi al final de la lista, y en **Obtener (Get)** el dato: Importe, Comercio o
  «Tarjeta o pase».
- **La notificación muestra un nombre de archivo.** La variable "Contenido de la URL" quedó con Tipo
  **Archivo (File) → Nombre (Name)**: cambiarla a **Texto (Text)**.
- **Al probar con ▶ sale "Vorta: no entendí el importe "". El pago no se registró."** Es lo esperado:
  sin un pago real no hay importe. Eso confirma que el atajo llega a Vorta; la clave se comprueba con
  el primer pago.
- **No hay pestaña Automatización.** En las versiones de iOS donde Atajos avisa "Your automations are
  now saved as shortcuts", la automatización se crea con el **+** de la lista de atajos; queda como un
  atajo llamado "Transacción" con el disparador "When … is tapped" arriba.

## Seguridad

- La clave solo registra gastos de su dueño: no lee, no edita, no borra. Quien la robe puede
  anotar gastos falsos, nada más; regenerarla la invalida al instante.
- El advisor de Supabase marca `registrar_pago_atajo` como `security definer` ejecutable por
  `anon`: es a propósito (el atajo no tiene sesión) y el hash de 256 bits es la autorización.
