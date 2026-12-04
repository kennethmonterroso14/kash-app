-- ══════════════════════════════════════════════════════════════════════
-- Cuentas en euros: el check, el tipo de cambio del euro, y Apple Pay
-- convirtiendo entre euros, dólares y la moneda del perfil (Q7.75 por US$1,
-- Q8.90 por €1) con un solo redondeo.
--
-- Corre la migración real encima del esquema, dos veces: tiene que ser idempotente.
-- ══════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on

begin;

-- El estado de producción antes de esta migración (20261014 aplicada): el
-- check sin euros y el perfil sin el tipo del euro. Así se prueba que la
-- migración AMPLÍA el check, no que el esquema nuevo ya lo traía.
alter table cuentas drop constraint cuentas_moneda_check;
alter table cuentas add constraint cuentas_moneda_check check (moneda in ('GTQ', 'USD'));
alter table profiles drop constraint profiles_tipo_cambio_eur_positivo;
alter table profiles drop column tipo_cambio_eur, drop column tipo_cambio_eur_actualizado_at;

\i :raiz/supabase/migrations/20261204000000_cuentas_euros.sql

grant usage on schema public to anon;

insert into auth.users (id) values ('aaaaaaaa-0000-0000-0000-000000000001');
insert into profiles (user_id, nombre) values ('aaaaaaaa-0000-0000-0000-000000000001', 'Ana');
insert into cuentas (id, user_id, nombre, tipo, saldo, color) values
  ('c1111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001', 'BAC Quetzales', 'corriente', 0, '#fff');
insert into cuentas (id, user_id, nombre, tipo, saldo, color, moneda) values
  ('c3333333-3333-3333-3333-333333333333', 'aaaaaaaa-0000-0000-0000-000000000001', 'BI Dólares', 'ahorro', 0, '#fff', 'USD'),
  ('c4444444-4444-4444-4444-444444444444', 'aaaaaaaa-0000-0000-0000-000000000001', 'Efectivo euros', 'efectivo', 0, '#fff', 'EUR');
insert into tarjetas_credito (id, user_id, nombre, limite_credito, deuda_actual, deuda_ciclo_anterior, dia_cierre, dia_pago, color)
values ('c2222222-2222-2222-2222-222222222222', 'aaaaaaaa-0000-0000-0000-000000000001', 'Visa Ysi', 1000000, 0, 0, 15, 5, '#fff');
insert into atajo_claves (user_id, clave_hash) values ('aaaaaaaa-0000-0000-0000-000000000001', encode(sha256('clave-ana'), 'hex'));
insert into atajo_tarjetas (user_id, nombre_wallet, cuenta_id) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Débito USD', 'c3333333-3333-3333-3333-333333333333'),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Débito EUR', 'c4444444-4444-4444-4444-444444444444');
insert into atajo_tarjetas (user_id, nombre_wallet, tarjeta_id) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Visa', 'c2222222-2222-2222-2222-222222222222');

create function pg_temp.exigir(p_ok boolean, p_que text) returns void
language plpgsql as $$ begin if not p_ok then raise exception 'FALLO: %', p_que; end if; end $$;
create function pg_temp.pago(p_centavos bigint, p_comercio text, p_tarjeta text, p_moneda text) returns jsonb
language sql as $$ select registrar_pago_atajo(encode(sha256('clave-ana'), 'hex'), p_centavos, p_comercio, p_tarjeta, p_moneda) $$;
create function pg_temp.saldo(p_id uuid) returns bigint language sql as
$$ select saldo from cuentas where id = p_id $$;
grant execute on all functions in schema pg_temp to anon;

-- ── El check y el tipo de cambio del euro ─────────────────────────────
select pg_temp.exigir((select moneda from cuentas where id = 'c4444444-4444-4444-4444-444444444444') = 'EUR', 'acepta euros');
do $$ begin
  update cuentas set moneda = 'JPY' where id = 'c1111111-1111-1111-1111-111111111111';
  raise exception 'FALLO: aceptó JPY';
exception when check_violation then null;
end $$;
select pg_temp.exigir((select tipo_cambio_eur = 890 and tipo_cambio_eur_actualizado_at is null
  from profiles where user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'el default del euro, sin verificar');
do $$ begin
  update profiles set tipo_cambio_eur = 0 where user_id = 'aaaaaaaa-0000-0000-0000-000000000001';
  raise exception 'FALLO: aceptó un tipo de cambio del euro en 0';
exception when check_violation then null;
end $$;

-- ── Apple Pay entre euros, dólares y quetzales ────────────────────────
set local role anon;
select pg_temp.exigir(pg_temp.pago(1500, 'Zara', 'Visa', 'EUR')
  @> '{"centavos": 13350, "moneda": "GTQ", "centavos_original": 1500, "moneda_original": "EUR"}',
  '€15.00 → Q133.50 en la tarjeta');
select pg_temp.exigir(pg_temp.pago(8900, 'Super', 'Débito EUR', 'GTQ') @> '{"centavos": 1000, "moneda": "EUR"}',
  'Q89.00 → €10.00 en la cuenta en euros');
-- Un solo redondeo: US$0.27 son €0.2351… → €0.24. Pasando por Q2.09 darían €0.23.
select pg_temp.exigir(pg_temp.pago(27, 'App', 'Débito EUR', 'USD') @> '{"centavos": 24, "moneda_original": "USD"}',
  'US$0.27 → €0.24');
select pg_temp.exigir(pg_temp.pago(1000, 'Tienda', 'Débito USD', 'EUR') @> '{"centavos": 1148, "moneda": "USD"}',
  '€10.00 → US$11.48 en la cuenta en dólares');
select pg_temp.exigir(not (pg_temp.pago(500, 'Café', 'Débito EUR', 'EUR') ? 'centavos_original'),
  'en euros a la cuenta en euros, tal cual');
select pg_temp.exigir(pg_temp.pago(4500, 'Tienda HN', 'Visa', 'HNL') @> '{"centavos": 4500, "moneda_importe": "HNL"}',
  'una moneda sin tipo de cambio, tal cual y dicha');
reset role;

select pg_temp.exigir(pg_temp.saldo('c4444444-4444-4444-4444-444444444444') = -(1000 + 24 + 500), 'la cuenta en euros bajó en euros');
select pg_temp.exigir(pg_temp.saldo('c3333333-3333-3333-3333-333333333333') = -1148, 'la cuenta en dólares bajó en dólares');
select pg_temp.exigir((select deuda_actual from tarjetas_credito where id = 'c2222222-2222-2222-2222-222222222222') = 13350 + 4500,
  'la tarjeta subió en quetzales');

-- ── Correrla otra vez no cambia nada ──────────────────────────────────
\i :raiz/supabase/migrations/20261204000000_cuentas_euros.sql
select pg_temp.exigir((select count(*) from pg_constraint where conname = 'cuentas_moneda_check') = 1, 'un solo check de moneda');
select pg_temp.exigir((select moneda from cuentas where id = 'c4444444-4444-4444-4444-444444444444') = 'EUR', 'la cuenta sigue en euros');
select pg_temp.exigir(has_function_privilege('anon', 'registrar_pago_atajo(text,bigint,text,text,text)', 'execute'), 'anon sigue pudiendo');
select pg_temp.exigir(not has_function_privilege('authenticated', 'registrar_pago_atajo(text,bigint,text,text,text)', 'execute'), 'authenticated sigue sin poder');

rollback;
