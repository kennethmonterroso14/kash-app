-- ══════════════════════════════════════════════════════════════════════
-- Tarjetas bimoneda: el lado en dólares (otra fila de tarjetas_credito),
-- lo que copia de su tarjeta, el cierre de los dos lados, los pagos entre
-- monedas (`cantidad_tarjeta`) y Apple Pay mandando lo pagado en dólares o
-- euros al lado en dólares. Perfil en quetzales: Q7.75 por US$1, Q8.90 por €1.
--
-- Corre la migración real encima del esquema, dos veces: tiene que ser idempotente.
-- ══════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on

begin;

-- El estado de producción antes de esta migración (20261204 aplicada): sin el
-- lado en dólares, sin `cantidad_tarjeta` y sin sus triggers. Así se prueba
-- que la migración los AGREGA, no que el esquema nuevo ya los traía.
drop trigger trg_tarjeta_lado_copiar on tarjetas_credito;
drop trigger trg_tarjeta_lado_propagar on tarjetas_credito;
drop trigger trg_moneda_pago_tc on transacciones;
drop function tarjeta_lado_copiar();
drop function tarjeta_lado_propagar();
drop function validar_moneda_pago_tc();
drop index tarjetas_credito_un_lado;
alter table tarjetas_credito
  drop constraint tc_moneda_valida,
  drop constraint tc_lado_en_otra_moneda,
  drop column tarjeta_principal_id;
alter table transacciones
  drop constraint cantidad_tarjeta_de_pago,
  drop column cantidad_tarjeta;

-- Una tarjeta que YA existía, con un cargo, como las de producción. Las
-- funciones del esquema nuevo leen `cantidad_tarjeta`, que todavía no existe:
-- el cargo entra con el trigger apagado y su reparto a mano, como lo habría
-- dejado el trigger anterior.
insert into auth.users (id) values
  ('aaaaaaaa-0000-0000-0000-000000000001'),
  ('bbbbbbbb-0000-0000-0000-000000000002');
insert into profiles (user_id, nombre) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Ana'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'Beto');
insert into tarjetas_credito (id, user_id, nombre, limite_credito, deuda_actual, deuda_ciclo_anterior, dia_cierre, dia_pago, color)
values ('c2222222-2222-2222-2222-222222222222', 'aaaaaaaa-0000-0000-0000-000000000001', 'Visa', 2000000, 5000, 0, 15, 5, '#123456'),
       ('d9999999-9999-9999-9999-999999999999', 'bbbbbbbb-0000-0000-0000-000000000002', 'Ajena', 1000000, 0, 0, 10, 1, '#fff');
alter table transacciones disable trigger trg_deuda_tc;
insert into transacciones (user_id, tarjeta_id, fecha, cantidad, descripcion, categoria, tipo, aplicado_ciclo_anterior, aplicado_actual)
values ('aaaaaaaa-0000-0000-0000-000000000001', 'c2222222-2222-2222-2222-222222222222', current_date, -5000, 'Café', 'Comida', 'gasto_tc', 0, 5000);
alter table transacciones enable trigger trg_deuda_tc;

\i :raiz/supabase/migrations/20261206000000_tarjetas_bimoneda.sql

grant usage on schema public to anon;
-- La derivación ordena por `created_at`, y `now()` es el mismo para todo lo
-- que se inserta en esta transacción: con el instante real, los movimientos
-- quedan en el orden en que pasaron, como en producción. El rollback lo deshace.
alter table transacciones alter column created_at set default clock_timestamp();

insert into cuentas (id, user_id, nombre, tipo, saldo, color) values
  ('c1111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001', 'BAC Quetzales', 'corriente', 0, '#fff');
insert into cuentas (id, user_id, nombre, tipo, saldo, color, moneda) values
  ('c3333333-3333-3333-3333-333333333333', 'aaaaaaaa-0000-0000-0000-000000000001', 'BI Dólares', 'ahorro', 0, '#fff', 'USD');

create function pg_temp.exigir(p_ok boolean, p_que text) returns void
language plpgsql as $$ begin if not p_ok then raise exception 'FALLO: %', p_que; end if; end $$;
-- Corre `p_sql` y exige que falle con un mensaje que contenga `p_patron`.
create function pg_temp.rechaza(p_sql text, p_patron text, p_que text) returns void
language plpgsql as $$
begin
  execute p_sql;
  raise exception 'FALLO: aceptó %', p_que;
exception when others then
  if sqlerrm like 'FALLO:%' or sqlerrm not like '%' || p_patron || '%' then
    raise exception 'FALLO: % → %', p_que, sqlerrm;
  end if;
end $$;
create function pg_temp.tc(p_id uuid) returns tarjetas_credito language sql as
$$ select * from tarjetas_credito where id = p_id $$;
create function pg_temp.saldo(p_id uuid) returns bigint language sql as
$$ select saldo from cuentas where id = p_id $$;

-- ── 1. El lado copia de su tarjeta lo que comparten ───────────────────
-- Se inserta con datos que no son los de la tarjeta: el trigger los pisa.
insert into tarjetas_credito (id, user_id, nombre, limite_credito, dia_cierre, dia_pago, moneda, tarjeta_principal_id)
values ('c4444444-4444-4444-4444-444444444444', 'aaaaaaaa-0000-0000-0000-000000000001', 'otra cosa', 1, 28, 2, 'USD',
        'c2222222-2222-2222-2222-222222222222');
select pg_temp.exigir((select (nombre, limite_credito, dia_cierre, dia_pago, color, activa) = ('Visa'::text, 2000000::bigint, 15::smallint, 5::smallint, '#123456'::text, true)
  from tarjetas_credito where id = 'c4444444-4444-4444-4444-444444444444'), 'el lado copia nombre, límite, fechas y color');
select pg_temp.exigir((pg_temp.tc('c2222222-2222-2222-2222-222222222222')).deuda_actual = 5000, 'la tarjeta de antes conserva su deuda');

-- Las reglas del lado.
select pg_temp.rechaza($$insert into tarjetas_credito (user_id, nombre, limite_credito, dia_cierre, dia_pago, moneda, tarjeta_principal_id)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'x', 1, 1, 1, 'USD', 'c2222222-2222-2222-2222-222222222222')$$,
  'tarjetas_credito_un_lado', 'un segundo lado en dólares');
select pg_temp.rechaza($$insert into tarjetas_credito (user_id, nombre, limite_credito, dia_cierre, dia_pago, moneda, tarjeta_principal_id)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'x', 1, 1, 1, 'USD', 'd9999999-9999-9999-9999-999999999999')$$,
  'tarjeta tuya', 'un lado colgado de la tarjeta de otro usuario');
select pg_temp.rechaza($$insert into tarjetas_credito (user_id, nombre, limite_credito, dia_cierre, dia_pago, moneda, tarjeta_principal_id)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'x', 1, 1, 1, 'USD', 'c4444444-4444-4444-4444-444444444444')$$,
  'a su vez un lado', 'el lado de un lado');
select pg_temp.rechaza($$insert into tarjetas_credito (user_id, nombre, limite_credito, dia_cierre, dia_pago, moneda)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'x', 1, 1, 1, 'USD')$$,
  'tc_lado_en_otra_moneda', 'una tarjeta suelta en dólares');
select pg_temp.rechaza($$insert into tarjetas_credito (user_id, nombre, limite_credito, dia_cierre, dia_pago, moneda, tarjeta_principal_id)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'x', 1, 1, 1, 'EUR', 'c2222222-2222-2222-2222-222222222222')$$,
  'tc_moneda_valida', 'un lado en euros');
select pg_temp.rechaza($$update tarjetas_credito set moneda = 'GTQ', tarjeta_principal_id = null
  where id = 'c4444444-4444-4444-4444-444444444444'$$, 'no cambian', 'convertir el lado en tarjeta');

-- ── 2. Editar la tarjeta edita el lado; archivarla lo archiva ─────────
update tarjetas_credito set nombre = 'Visa Oro', dia_cierre = 20, dia_pago = 8, limite_credito = 2500000
 where id = 'c2222222-2222-2222-2222-222222222222';
select pg_temp.exigir((select (nombre, dia_cierre, dia_pago, limite_credito) = ('Visa Oro'::text, 20::smallint, 8::smallint, 2500000::bigint)
  from tarjetas_credito where id = 'c4444444-4444-4444-4444-444444444444'), 'la edición se propaga al lado');
update tarjetas_credito set nombre = 'Me quiero ir' where id = 'c4444444-4444-4444-4444-444444444444';
select pg_temp.exigir((pg_temp.tc('c4444444-4444-4444-4444-444444444444')).nombre = 'Visa Oro', 'el lado no se edita suelto');

update tarjetas_credito set activa = false where id = 'c2222222-2222-2222-2222-222222222222';
select pg_temp.exigir(not (pg_temp.tc('c4444444-4444-4444-4444-444444444444')).activa, 'archivar la tarjeta archiva el lado');
update tarjetas_credito set activa = true where id = 'c4444444-4444-4444-4444-444444444444';
select pg_temp.exigir(not (pg_temp.tc('c4444444-4444-4444-4444-444444444444')).activa, 'con la tarjeta archivada el lado no se activa');
update tarjetas_credito set activa = true where id = 'c2222222-2222-2222-2222-222222222222';
select pg_temp.exigir(not (pg_temp.tc('c4444444-4444-4444-4444-444444444444')).activa, 'reactivar la tarjeta no revive el lado');
update tarjetas_credito set activa = true where id = 'c4444444-4444-4444-4444-444444444444';
select pg_temp.exigir((pg_temp.tc('c4444444-4444-4444-4444-444444444444')).activa, 'el lado se reactiva solo');

-- ── 3. Un cargo en dólares engorda el lado, no la tarjeta ─────────────
insert into ciclos_tc (id, tarjeta_id, user_id, fecha_inicio, fecha_cierre, fecha_pago) values
  ('e1111111-1111-1111-1111-111111111111', 'c4444444-4444-4444-4444-444444444444', 'aaaaaaaa-0000-0000-0000-000000000001',
   current_date - 10, current_date + 10, current_date + 20);
do $$
declare v_ctid_antes tid;
begin
  insert into transacciones (user_id, tarjeta_id, ciclo_id, fecha, cantidad, descripcion, categoria, tipo)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'c4444444-4444-4444-4444-444444444444', 'e1111111-1111-1111-1111-111111111111',
          current_date, -1500, 'Steam', 'Entretenimiento', 'gasto_tc');
  perform pg_temp.exigir((pg_temp.tc('c4444444-4444-4444-4444-444444444444')).deuda_actual = 1500, 'US$15 en el ciclo del lado');
  perform pg_temp.exigir((pg_temp.tc('c2222222-2222-2222-2222-222222222222')).deuda_actual = 5000, 'la tarjeta no se movió');

  -- Un cargo a la tarjeta actualiza su deuda, y eso no toca al lado.
  select ctid into v_ctid_antes from tarjetas_credito where id = 'c4444444-4444-4444-4444-444444444444';
  insert into transacciones (user_id, tarjeta_id, fecha, cantidad, descripcion, categoria, tipo)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'c2222222-2222-2222-2222-222222222222', current_date, -2000, 'Pan', 'Comida', 'gasto_tc');
  perform pg_temp.exigir((select ctid from tarjetas_credito where id = 'c4444444-4444-4444-4444-444444444444') = v_ctid_antes,
    'la deuda de la tarjeta no reescribe al lado');
end $$;

-- ── 4. Cerrar el ciclo cierra los dos lados ───────────────────────────
set local "request.jwt.claim.sub" = 'aaaaaaaa-0000-0000-0000-000000000001';
select cerrar_ciclo_tc('c2222222-2222-2222-2222-222222222222');
select pg_temp.exigir((select (deuda_ciclo_anterior, deuda_actual) = (7000::bigint, 0::bigint)
  from tarjetas_credito where id = 'c2222222-2222-2222-2222-222222222222'), 'la tarjeta cerró Q70');
select pg_temp.exigir((select (deuda_ciclo_anterior, deuda_actual) = (1500::bigint, 0::bigint)
  from tarjetas_credito where id = 'c4444444-4444-4444-4444-444444444444'), 'el lado cerró US$15');
select pg_temp.exigir((select estado::text = 'cerrado' and cerrado_at is not null and saldo_final = 1500
  from ciclos_tc where id = 'e1111111-1111-1111-1111-111111111111'), 'el ciclo del lado quedó cerrado con su saldo');
select pg_temp.exigir((select count(*) = 1 from ciclos_tc
  where tarjeta_id = 'c4444444-4444-4444-4444-444444444444' and estado::text = 'abierto'), 'el lado tiene su ciclo sucesor');
select pg_temp.exigir((select aplicado_ciclo_anterior = 1500 and aplicado_actual = 0 from transacciones where descripcion = 'Steam'),
  'el reparto del cargo en dólares se movió con el cierre');

-- Un mes con compras solo en dólares: la tarjeta no tiene nada y el lado igual cierra.
insert into transacciones (user_id, tarjeta_id, fecha, cantidad, descripcion, categoria, tipo)
values ('aaaaaaaa-0000-0000-0000-000000000001', 'c4444444-4444-4444-4444-444444444444', current_date, -300, 'App', 'Otros', 'gasto_tc');
select cerrar_ciclo_tc('c2222222-2222-2222-2222-222222222222');
select pg_temp.exigir((pg_temp.tc('c4444444-4444-4444-4444-444444444444')).deuda_ciclo_anterior = 1800, 'el lado cerró solo');
select pg_temp.exigir((pg_temp.tc('c2222222-2222-2222-2222-222222222222')).deuda_ciclo_anterior = 7000, 'la tarjeta sin nada no cambió');

-- ── 5. Pagar el lado en dólares ───────────────────────────────────────
-- Desde la cuenta en dólares: el mismo número baja la cuenta y la deuda.
insert into transacciones (user_id, cuenta_id, tarjeta_id, fecha, cantidad, descripcion, categoria, tipo)
values ('aaaaaaaa-0000-0000-0000-000000000001', 'c3333333-3333-3333-3333-333333333333', 'c4444444-4444-4444-4444-444444444444',
        current_date, -1000, 'Pago tarjeta', 'Pago Deudas', 'pago_tc');
select pg_temp.exigir((pg_temp.tc('c4444444-4444-4444-4444-444444444444')).deuda_ciclo_anterior = 800, 'US$10 pagados del lado');
select pg_temp.exigir(pg_temp.saldo('c3333333-3333-3333-3333-333333333333') = -1000, 'US$10 salieron de la cuenta en dólares');

-- Desde quetzales hace falta decir cuánto bajó la deuda.
select pg_temp.rechaza($$insert into transacciones (user_id, cuenta_id, tarjeta_id, fecha, cantidad, descripcion, categoria, tipo)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'c1111111-1111-1111-1111-111111111111', 'c4444444-4444-4444-4444-444444444444',
          current_date, -6200, 'Pago', 'Pago Deudas', 'pago_tc')$$, 'necesita cantidad_tarjeta', 'un pago entre monedas sin cantidad_tarjeta');
select pg_temp.rechaza($$insert into transacciones (user_id, cuenta_id, tarjeta_id, fecha, cantidad, descripcion, categoria, tipo, cantidad_tarjeta)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'c1111111-1111-1111-1111-111111111111', 'c2222222-2222-2222-2222-222222222222',
          current_date, -1000, 'Pago', 'Pago Deudas', 'pago_tc', -1000)$$, 'solo para un pago entre monedas', 'cantidad_tarjeta en la misma moneda');
select pg_temp.rechaza($$insert into transacciones (user_id, cuenta_id, fecha, cantidad, descripcion, categoria, tipo, cantidad_tarjeta)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'c1111111-1111-1111-1111-111111111111', current_date, -1000, 'x', 'Otros', 'gasto', -1000)$$,
  'cantidad_tarjeta_de_pago', 'cantidad_tarjeta en un gasto');
select pg_temp.rechaza($$insert into transacciones (user_id, cuenta_id, tarjeta_id, fecha, cantidad, descripcion, categoria, tipo, cantidad_tarjeta)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'c1111111-1111-1111-1111-111111111111', 'c4444444-4444-4444-4444-444444444444',
          current_date, -6200, 'Pago', 'Pago Deudas', 'pago_tc', 800)$$, 'cantidad_tarjeta_de_pago', 'cantidad_tarjeta positiva');

-- US$8 pagados con Q62.40 (el banco usó Q7.80): la cuenta baja Q62.40 y la deuda US$8.
insert into transacciones (id, user_id, cuenta_id, tarjeta_id, fecha, cantidad, descripcion, categoria, tipo, cantidad_tarjeta)
values ('f1111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001',
        'c1111111-1111-1111-1111-111111111111', 'c4444444-4444-4444-4444-444444444444',
        current_date, -6240, 'Pago tarjeta', 'Pago Deudas', 'pago_tc', -800);
select pg_temp.exigir((pg_temp.tc('c4444444-4444-4444-4444-444444444444')).deuda_ciclo_anterior = 0, 'el pago en quetzales liquidó los US$8');
select pg_temp.exigir(pg_temp.saldo('c1111111-1111-1111-1111-111111111111') = -6240, 'y salieron Q62.40 de la cuenta');
select pg_temp.exigir((select aplicado_ciclo_anterior = -800 from transacciones where id = 'f1111111-1111-1111-1111-111111111111'),
  'el reparto quedó en dólares');

-- Borrarlo devuelve exactamente lo de cada lado.
delete from transacciones where id = 'f1111111-1111-1111-1111-111111111111';
select pg_temp.exigir((pg_temp.tc('c4444444-4444-4444-4444-444444444444')).deuda_ciclo_anterior = 800, 'borrar el pago devuelve los US$8');
select pg_temp.exigir(pg_temp.saldo('c1111111-1111-1111-1111-111111111111') = 0, 'y los Q62.40');
insert into transacciones (user_id, cuenta_id, tarjeta_id, fecha, cantidad, descripcion, categoria, tipo, cantidad_tarjeta)
values ('aaaaaaaa-0000-0000-0000-000000000001', 'c1111111-1111-1111-1111-111111111111', 'c4444444-4444-4444-4444-444444444444',
        current_date, -3900, 'Pago tarjeta', 'Pago Deudas', 'pago_tc', -500);
select pg_temp.exigir((pg_temp.tc('c4444444-4444-4444-4444-444444444444')).deuda_ciclo_anterior = 300,
  'Q39 pagaron US$5: la deuda baja cantidad_tarjeta, no cantidad');

-- ── 6. La derivación y la verificación ven lo mismo que el trigger ────
select pg_temp.exigir((select bucket_anterior = 300 and bucket_actual = 0 and derivable
  from deuda_tc_derivada('c4444444-4444-4444-4444-444444444444')), 'la derivación usa cantidad_tarjeta');
select pg_temp.exigir((select bool_and(cuadra) from reconciliar_deuda_tc()
  where tarjeta_id in ('c2222222-2222-2222-2222-222222222222', 'c4444444-4444-4444-4444-444444444444')), 'la tarjeta y su lado cuadran');
select pg_temp.exigir(not exists (select 1 from verificar_reparto_tc('c4444444-4444-4444-4444-444444444444')),
  'ningún pago del lado repartió más de lo que había');

-- ── 7. Apple Pay ──────────────────────────────────────────────────────
reset "request.jwt.claim.sub";
insert into atajo_claves (user_id, clave_hash) values ('aaaaaaaa-0000-0000-0000-000000000001', encode(sha256('clave-ana'), 'hex'));
insert into atajo_tarjetas (user_id, nombre_wallet, tarjeta_id) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Visa', 'c2222222-2222-2222-2222-222222222222');
create function pg_temp.pago(p_centavos bigint, p_comercio text, p_moneda text) returns jsonb
language sql as $$ select registrar_pago_atajo(encode(sha256('clave-ana'), 'hex'), p_centavos, p_comercio, 'Visa', p_moneda) $$;
create function pg_temp.donde(p_comercio text) returns uuid language sql as
$$ select tarjeta_id from transacciones where descripcion = p_comercio $$;
grant execute on all functions in schema pg_temp to anon;

set local role anon;
select pg_temp.exigir(pg_temp.pago(1500, 'Netflix', 'USD') @> '{"centavos": 1500, "moneda": "USD"}'
  and not (pg_temp.pago(1500, 'Netflix', 'USD') ? 'centavos_original'), 'US$15 al lado, sin convertir');
-- €10 a dólares con un solo redondeo: 1000 × 890 / 775 = 1148.38… → US$11.48.
select pg_temp.exigir(pg_temp.pago(1000, 'Zara', 'EUR') @> '{"centavos": 1148, "moneda": "USD", "moneda_original": "EUR"}',
  '€10 al lado, en dólares');
select pg_temp.exigir(pg_temp.pago(700, 'Uber', '$') @> '{"centavos": 700, "moneda": "USD"}', 'un "$" a secas, al lado');
select pg_temp.exigir(pg_temp.pago(4500, 'Super', 'GTQ') @> '{"centavos": 4500, "moneda": "GTQ"}', 'Q45 a la tarjeta');
select pg_temp.exigir(pg_temp.pago(2000, 'Tienda', null) @> '{"centavos": 2000, "moneda": "GTQ"}', 'sin símbolo, a la tarjeta');
select pg_temp.exigir(pg_temp.pago(4500, 'Tienda HN', 'HNL') @> '{"centavos": 4500, "moneda": "GTQ", "moneda_importe": "HNL"}',
  'lempiras: a la tarjeta, tal cual y dicho');
reset role;

select pg_temp.exigir(pg_temp.donde('Netflix') = 'c4444444-4444-4444-4444-444444444444', 'Netflix quedó en el lado');
select pg_temp.exigir(pg_temp.donde('Zara') = 'c4444444-4444-4444-4444-444444444444', 'Zara quedó en el lado');
select pg_temp.exigir(pg_temp.donde('Uber') = 'c4444444-4444-4444-4444-444444444444', 'Uber quedó en el lado');
select pg_temp.exigir(pg_temp.donde('Super') = 'c2222222-2222-2222-2222-222222222222', 'Super quedó en la tarjeta');
select pg_temp.exigir(pg_temp.donde('Tienda HN') = 'c2222222-2222-2222-2222-222222222222', 'las lempiras quedaron en la tarjeta');
select pg_temp.exigir((select count(*) = 1 from transacciones where descripcion = 'Netflix'), 'el reintento no duplicó');
select pg_temp.exigir((pg_temp.tc('c4444444-4444-4444-4444-444444444444')).deuda_actual = 1500 + 1148 + 700,
  'la deuda del lado subió en dólares');

-- Con el lado apagado, lo pagado en dólares vuelve a la tarjeta, convertido.
update tarjetas_credito set activa = false where id = 'c4444444-4444-4444-4444-444444444444';
set local role anon;
select pg_temp.exigir(pg_temp.pago(1000, 'Spotify', 'USD') @> '{"centavos": 7750, "moneda": "GTQ", "moneda_original": "USD"}',
  'sin lado activo, US$10 → Q77.50 en la tarjeta');
reset role;
select pg_temp.exigir(pg_temp.donde('Spotify') = 'c2222222-2222-2222-2222-222222222222', 'Spotify quedó en la tarjeta');

-- ── 8. Correrla otra vez no cambia nada ───────────────────────────────
\i :raiz/supabase/migrations/20261206000000_tarjetas_bimoneda.sql
select pg_temp.exigir((select count(*) from pg_constraint
  where conname in ('tc_moneda_valida', 'tc_lado_en_otra_moneda', 'cantidad_tarjeta_de_pago')) = 3, 'un solo check de cada uno');
select pg_temp.exigir((select count(*) from pg_trigger
  where tgname in ('trg_tarjeta_lado_copiar', 'trg_tarjeta_lado_propagar', 'trg_moneda_pago_tc')) = 3, 'un solo trigger de cada uno');
select pg_temp.exigir((pg_temp.tc('c4444444-4444-4444-4444-444444444444')).tarjeta_principal_id = 'c2222222-2222-2222-2222-222222222222',
  'el lado sigue colgado de su tarjeta');
select pg_temp.exigir(has_function_privilege('anon', 'registrar_pago_atajo(text,bigint,text,text,text)', 'execute'), 'anon sigue pudiendo');
select pg_temp.exigir(not has_function_privilege('authenticated', 'registrar_pago_atajo(text,bigint,text,text,text)', 'execute'),
  'authenticated sigue sin poder');

rollback;
