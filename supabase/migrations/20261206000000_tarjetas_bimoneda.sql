-- ══════════════════════════════════════════════════════════════════════
-- VORTA — Migración: tarjetas bimoneda
-- Archivo: supabase/migrations/20261206000000_tarjetas_bimoneda.sql
--
-- Correr a mano en Supabase → SQL Editor → New query, con NADA seleccionado.
-- REQUIERE 20261204000000_cuentas_euros.sql aplicada antes: el
-- registrar_pago_atajo de abajo es el que ya convierte euros.
--
-- QUÉ HACE (docs/superpowers/specs/2026-12-06-tarjetas-bimoneda-design.md)
--   · `tarjetas_credito.tarjeta_principal_id`: el saldo en dólares de una
--     tarjeta bimoneda es otra fila, su LADO EN DÓLARES (`moneda = 'USD'`).
--     Checks de moneda, un lado por moneda, y los triggers que le copian a
--     cada lado lo que comparte con su tarjeta (schema.sql, 6b).
--   · `cerrar_ciclo_tc` cierra también el lado en dólares, en la misma
--     transacción.
--   · `transacciones.cantidad_tarjeta`: un pago desde una cuenta en otra
--     moneda baja la deuda con esto, en la moneda de la tarjeta. Lo usan
--     trg_deuda_tc, deuda_tc_derivada y verificar_reparto_tc, y
--     trg_moneda_pago_tc lo exige cuando las monedas difieren (6c).
--   · `registrar_pago_atajo`: lo pagado en dólares o en euros con una
--     tarjeta bimoneda va a su lado en dólares.
--   `create or replace` conserva los permisos de cada función.
--
-- Aditiva e idempotente. `supabase/schema.sql` es el autoritativo.
-- ══════════════════════════════════════════════════════════════════════

-- ── 1. El lado en dólares ─────────────────────────────────────────────
alter table tarjetas_credito
  add column if not exists tarjeta_principal_id uuid references tarjetas_credito(id) on delete cascade;
do $$ begin
  alter table tarjetas_credito add constraint tc_moneda_valida check (moneda in ('GTQ', 'USD'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table tarjetas_credito add constraint tc_lado_en_otra_moneda
    check ((moneda = 'GTQ') = (tarjeta_principal_id is null));
exception when duplicate_object then null; end $$;
-- Un lado por moneda (y el índice de la FK: un DELETE de la tarjeta lo usa).
create unique index if not exists tarjetas_credito_un_lado
  on tarjetas_credito(tarjeta_principal_id, moneda) where tarjeta_principal_id is not null;

-- ── 2. Pagos entre monedas ────────────────────────────────────────────
alter table transacciones
  add column if not exists cantidad_tarjeta bigint;
do $$ begin
  alter table transacciones add constraint cantidad_tarjeta_de_pago
    check (cantidad_tarjeta is null or (tipo = 'pago_tc' and cantidad_tarjeta < 0));
exception when duplicate_object then null; end $$;

-- ── 3. Los triggers del lado y la moneda de un pago ───────────────────
create or replace function tarjeta_lado_copiar()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_tc record;
begin
  if TG_OP = 'UPDATE'
     and (NEW.moneda, NEW.tarjeta_principal_id) is distinct from (OLD.moneda, OLD.tarjeta_principal_id) then
    raise exception 'La moneda de una tarjeta y de qué tarjeta es un lado no cambian: cambiarlas reetiquetaría su deuda';
  end if;
  if NEW.tarjeta_principal_id is null then
    return NEW;
  end if;

  select nombre, banco, ultimos_4, limite_credito, dia_cierre, dia_pago, color, activa,
         tarjeta_principal_id
    into v_tc
    from tarjetas_credito
   where id = NEW.tarjeta_principal_id
     and user_id = NEW.user_id;
  if not found or v_tc.tarjeta_principal_id is not null then
    raise exception 'El lado en otra moneda tiene que ser de una tarjeta tuya, que no sea a su vez un lado';
  end if;

  NEW.nombre         := v_tc.nombre;
  NEW.banco          := v_tc.banco;
  NEW.ultimos_4      := v_tc.ultimos_4;
  NEW.limite_credito := v_tc.limite_credito;
  NEW.dia_cierre     := v_tc.dia_cierre;
  NEW.dia_pago       := v_tc.dia_pago;
  NEW.color          := v_tc.color;
  NEW.activa         := NEW.activa and v_tc.activa;
  return NEW;
end;
$$;

drop trigger if exists trg_tarjeta_lado_copiar on tarjetas_credito;
create trigger trg_tarjeta_lado_copiar
  before insert or update on tarjetas_credito
  for each row execute function tarjeta_lado_copiar();

create or replace function tarjeta_lado_propagar()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- Solo si cambió algo compartido: trg_deuda_tc y cerrar_ciclo_tc actualizan
  -- la tarjeta en cada movimiento y eso no tiene que tocar al lado.
  if NEW.tarjeta_principal_id is null
     and (NEW.nombre, NEW.banco, NEW.ultimos_4, NEW.limite_credito, NEW.dia_cierre, NEW.dia_pago, NEW.color, NEW.activa)
         is distinct from
         (OLD.nombre, OLD.banco, OLD.ultimos_4, OLD.limite_credito, OLD.dia_cierre, OLD.dia_pago, OLD.color, OLD.activa) then
    -- El UPDATE dispara trg_tarjeta_lado_copiar en cada lado, que copia lo
    -- compartido; acá solo se decide `activa`.
    update tarjetas_credito
       set activa = activa and NEW.activa
     where tarjeta_principal_id = NEW.id
       and user_id = NEW.user_id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_tarjeta_lado_propagar on tarjetas_credito;
create trigger trg_tarjeta_lado_propagar
  after update on tarjetas_credito
  for each row execute function tarjeta_lado_propagar();

-- ══════════════════════════════════════════════════════════════════════
-- 6c. TRIGGER: un pago de tarjeta entre monedas dice cuánto bajó la deuda
--     (migración 20261206000000)
--
--    trg_deuda_tc baja la deuda con `coalesce(cantidad_tarjeta, cantidad)` y
--    el saldo de la cuenta baja con `cantidad`. Si la cuenta y la tarjeta son
--    de monedas distintas y falta `cantidad_tarjeta`, un pago de Q775 al lado
--    en dólares bajaría US$775 de deuda. Y con las dos en la misma moneda,
--    `cantidad_tarjeta` haría que la deuda baje otra cosa que lo que salió de
--    la cuenta. Las dos se rechazan.
-- ══════════════════════════════════════════════════════════════════════

create or replace function validar_moneda_pago_tc()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_cuenta  text;
  v_tarjeta text;
begin
  if NEW.tipo <> 'pago_tc' or NEW.cuenta_id is null or NEW.tarjeta_id is null then
    return NEW;
  end if;
  if TG_OP = 'UPDATE'
     and (NEW.cuenta_id, NEW.tarjeta_id, NEW.cantidad_tarjeta)
         is not distinct from (OLD.cuenta_id, OLD.tarjeta_id, OLD.cantidad_tarjeta) then
    return NEW;
  end if;

  select moneda into v_cuenta  from cuentas          where id = NEW.cuenta_id  and user_id = NEW.user_id;
  select moneda into v_tarjeta from tarjetas_credito where id = NEW.tarjeta_id and user_id = NEW.user_id;
  if v_cuenta is distinct from v_tarjeta and NEW.cantidad_tarjeta is null then
    raise exception 'Un pago desde una cuenta en otra moneda necesita cantidad_tarjeta: lo que bajó la deuda, en la moneda de la tarjeta';
  end if;
  if v_cuenta = v_tarjeta and NEW.cantidad_tarjeta is not null then
    raise exception 'cantidad_tarjeta es solo para un pago entre monedas: en la misma moneda la deuda baja lo que sale de la cuenta';
  end if;
  return NEW;
end;
$$;

-- El orden frente a trg_deuda_tc no importa: si este lanza, se deshace todo.
drop trigger if exists trg_moneda_pago_tc on transacciones;
create trigger trg_moneda_pago_tc
  before insert or update on transacciones
  for each row execute function validar_moneda_pago_tc();

-- ── 4. La deuda baja en la moneda de la tarjeta ──────────────────────
create or replace function actualizar_deuda_tc()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ant   bigint;   -- deuda_ciclo_anterior de la tarjeta (ya bloqueada)
  v_act   bigint;   -- deuda_actual de la tarjeta (ya bloqueada)
  v_monto bigint;   -- monto absoluto del movimiento
  v_d_ant bigint;   -- delta a aplicar sobre deuda_ciclo_anterior
  v_d_act bigint;   -- delta a aplicar sobre deuda_actual
begin
  -- Escape hatch para operaciones que reescriben el reparto a mano:
  -- cerrar_ciclo_tc migra el reparto de los cargos que arrastra de un bucket
  -- al otro, y sin esto el paso 2 lo recalcularía desde `cantidad` y volvería
  -- a aplicar el delta. `set_config(..., true)` es local a la transacción, así
  -- que no puede quedar encendido ni filtrarse a otra sesión.
  if coalesce(current_setting('vorta.reparto_manual', true), 'off') = 'on' then
    if TG_OP = 'DELETE' then
      return OLD;
    end if;
    return NEW;
  end if;

  -- ── 1. Revertir el efecto de OLD (UPDATE y DELETE) ──────────────────
  if TG_OP in ('UPDATE', 'DELETE')
     and OLD.tarjeta_id is not null
     and OLD.tipo in ('gasto_tc', 'pago_tc') then

    if OLD.aplicado_ciclo_anterior is null or OLD.aplicado_actual is null then
      -- Fila anterior a la migración: el reparto no se guardó y adivinarlo
      -- puede borrar deuda real. Se rechaza en vez de corromper la tarjeta.
      raise exception
        'La transacción % no tiene reparto de deuda registrado (aplicado_ciclo_anterior / aplicado_actual). Corré el backfill de supabase/migrations/20260917000000_fix_deuda_tc_y_cierre_ciclo.sql antes de editarla o eliminarla.',
        OLD.id;
    end if;

    update tarjetas_credito
       set deuda_ciclo_anterior = greatest(0, deuda_ciclo_anterior - OLD.aplicado_ciclo_anterior),
           deuda_actual         = greatest(0, deuda_actual         - OLD.aplicado_actual)
     where id = OLD.tarjeta_id
       and user_id = OLD.user_id;
  end if;

  -- ── 2. Aplicar el efecto de NEW (INSERT y UPDATE) ───────────────────
  if TG_OP in ('INSERT', 'UPDATE') then
    if NEW.tarjeta_id is not null and NEW.tipo in ('gasto_tc', 'pago_tc') then
      -- En la moneda de la tarjeta: un pago desde una cuenta en otra moneda
      -- trae lo que bajó la deuda en `cantidad_tarjeta` (sección 6c).
      v_monto := abs(coalesce(NEW.cantidad_tarjeta, NEW.cantidad));

      select deuda_ciclo_anterior, deuda_actual
        into v_ant, v_act
        from tarjetas_credito
       where id = NEW.tarjeta_id
         and user_id = NEW.user_id
         for update;
      if not found then
        raise exception 'La tarjeta % no existe o no pertenece al usuario %',
          NEW.tarjeta_id, NEW.user_id;
      end if;

      if NEW.tipo = 'gasto_tc' then
        -- Un cargo siempre engorda el ciclo abierto.
        v_d_ant := 0;
        v_d_act := v_monto;
      else
        -- Un pago liquida primero el estado de cuenta ya cerrado y el
        -- sobrante baja el ciclo abierto. v_d_ant / v_d_act son negativos.
        v_d_ant := - least(v_monto, v_ant);
        v_d_act := - least(v_monto + v_d_ant, v_act);
      end if;

      NEW.aplicado_ciclo_anterior := v_d_ant;
      NEW.aplicado_actual         := v_d_act;

      update tarjetas_credito
         set deuda_ciclo_anterior = greatest(0, deuda_ciclo_anterior + v_d_ant),
             deuda_actual         = greatest(0, deuda_actual         + v_d_act)
       where id = NEW.tarjeta_id
         and user_id = NEW.user_id;
    else
      -- Movimiento que no toca deuda de TC: reparto explícitamente vacío.
      NEW.aplicado_ciclo_anterior := 0;
      NEW.aplicado_actual         := 0;
    end if;
  end if;

  if TG_OP = 'DELETE' then
    return OLD;
  end if;
  return NEW;
end;
$$;

create or replace function deuda_tc_derivada(p_tarjeta_id uuid)
returns table (
  bucket_anterior bigint,
  bucket_actual   bigint,
  derivable       boolean,
  motivo          text
)
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_ev        record;
  v_ant       bigint := 0;
  v_act       bigint := 0;
  v_monto     bigint;
  v_d_ant     bigint;
  v_sin_sello int;
begin
  -- `security invoker` (el default): RLS limita qué tarjetas se ven. Se
  -- verifica explícitamente para no devolver (0, 0) — un cero silencioso se
  -- lee como "esta tarjeta no debe nada", que es una respuesta peor que un
  -- error.
  if not exists (select 1 from tarjetas_credito where id = p_tarjeta_id) then
    raise exception 'Tarjeta % no encontrada', p_tarjeta_id;
  end if;

  select count(*) into v_sin_sello
    from ciclos_tc
   where tarjeta_id = p_tarjeta_id
     and estado::text <> 'abierto'
     and cerrado_at is null;

  if v_sin_sello > 0 then
    return query select null::bigint, null::bigint, false,
      format('%s ciclo(s) se cerraron antes de que existiera cerrado_at, así que no se puede saber en qué momento su deuda cambió de bucket. Ese tramo no es derivable.', v_sin_sello);
    return;
  end if;

  for v_ev in
    -- Cargos y pagos, en orden de inserción, en la moneda de la tarjeta (el
    -- mismo monto que aplicó el trigger).
    select x.created_at as t, 0 as clase, x.tipo::text as tipo, abs(coalesce(x.cantidad_tarjeta, x.cantidad)) as monto, x.id
      from transacciones x
     where x.tarjeta_id = p_tarjeta_id
       and x.tipo in ('gasto_tc', 'pago_tc')
    union all
    -- Cierres, en el instante real en que ocurrieron.
    select c.cerrado_at, 1, 'cierre', 0::bigint, c.id
      from ciclos_tc c
     where c.tarjeta_id = p_tarjeta_id
       and c.cerrado_at is not null
    -- `clase` desempata un cargo y un cierre del mismo instante (el cargo
    -- primero), e `id` desempata lo demás. `transacciones.created_at` es
    -- `now()`, o sea el inicio de la transacción, así que dos filas insertadas
    -- en la misma transacción lo comparten; el cliente inserta una por
    -- request, y para dos cargos el orden no cambia el resultado.
    order by t, clase, id
  loop
    if v_ev.tipo = 'gasto_tc' then
      v_act := v_act + v_ev.monto;
    elsif v_ev.tipo = 'pago_tc' then
      v_monto := v_ev.monto;
      v_d_ant := least(v_monto, v_ant);
      v_ant   := v_ant - v_d_ant;
      v_act   := v_act - least(v_monto - v_d_ant, v_act);
    else
      -- Cierre: lo que estaba en el ciclo abierto pasa al estado de cuenta.
      v_ant := v_ant + v_act;
      v_act := 0;
    end if;
  end loop;

  return query select v_ant, v_act, true, null::text;
end;
$$;

create or replace function verificar_reparto_tc(p_tarjeta_id uuid)
returns table (
  transaccion_id   uuid,
  fecha            date,
  monto            bigint,
  reparto_guardado bigint,
  habia_para_pagar bigint,
  exceso           bigint
)
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_ev    record;
  v_ant   bigint := 0;
  v_act   bigint := 0;
  v_monto bigint;
  v_d_ant bigint;
  v_rep   bigint;
begin
  if not exists (select 1 from tarjetas_credito where id = p_tarjeta_id) then
    raise exception 'Tarjeta % no encontrada', p_tarjeta_id;
  end if;

  for v_ev in
    select x.created_at as t, 0 as clase, x.tipo::text as tipo, abs(coalesce(x.cantidad_tarjeta, x.cantidad)) as monto,
           x.id, x.fecha,
           abs(coalesce(x.aplicado_ciclo_anterior, 0)) + abs(coalesce(x.aplicado_actual, 0)) as reparto
      from transacciones x
     where x.tarjeta_id = p_tarjeta_id
       and x.tipo in ('gasto_tc', 'pago_tc')
    union all
    select c.cerrado_at, 1, 'cierre', 0::bigint, c.id, null::date, 0::bigint
      from ciclos_tc c
     where c.tarjeta_id = p_tarjeta_id
       and c.cerrado_at is not null
    order by t, clase, id
  loop
    if v_ev.tipo = 'gasto_tc' then
      v_act := v_act + v_ev.monto;
    elsif v_ev.tipo = 'pago_tc' then
      v_monto := v_ev.monto;
      v_rep   := v_ev.reparto;

      -- Lo que había para pagar justo antes de este pago.
      if v_rep > v_ant + v_act then
        return query select v_ev.id, v_ev.fecha, v_monto, v_rep, v_ant + v_act,
                            v_rep - (v_ant + v_act);
      end if;

      v_d_ant := least(v_monto, v_ant);
      v_ant   := v_ant - v_d_ant;
      v_act   := v_act - least(v_monto - v_d_ant, v_act);
    else
      v_ant := v_ant + v_act;
      v_act := 0;
    end if;
  end loop;
end;
$$;

-- ── 5. Cerrar el ciclo cierra los dos lados ───────────────────────────
create or replace function cerrar_ciclo_tc(p_tarjeta_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid           uuid := auth.uid();
  v_tc            record;
  v_lado          record;
  v_ciclo_id      uuid;
  v_ciclos_cerr   uuid[];
  v_ultimo_cierre date;
  v_inicio        date;
  v_cierre        date;
  v_pago          date;
begin
  if v_uid is null then
    raise exception 'cerrar_ciclo_tc requiere una sesión autenticada';
  end if;
  -- Un asistente de IA solo cierra ciclos si la persona le permitió modificar
  -- (Ajustes → Asistentes de IA). Ver la sección 4b.
  if not public.ia_puede_modificar() then
    raise exception 'cerrar_ciclo_tc no está permitido para este asistente de IA';
  end if;

  select id, dia_cierre, dia_pago, deuda_actual
    into v_tc
    from tarjetas_credito
   where id = p_tarjeta_id
     and user_id = v_uid
     for update;
  if not found then
    raise exception 'Tarjeta % no encontrada para el usuario actual', p_tarjeta_id;
  end if;

  -- Los lados activos de una bimoneda, ANTES del "nada que cerrar" de abajo:
  -- en un mes con compras solo en dólares el lado en quetzales no tiene nada,
  -- y el de dólares igual tiene que cerrar. La tarjeta ya quedó bloqueada
  -- arriba: el mismo orden (tarjeta → lado) que una edición que se propaga.
  for v_lado in
    select id from tarjetas_credito
     where tarjeta_principal_id = p_tarjeta_id
       and user_id = v_uid
       and activa
  loop
    perform cerrar_ciclo_tc(v_lado.id);
  end loop;

  select id into v_ciclo_id
    from ciclos_tc
   where tarjeta_id = p_tarjeta_id
     and user_id = v_uid
     and estado = 'abierto'
   order by fecha_inicio desc
   limit 1;

  -- Nada que cerrar: sin deuda abierta y sin cargos en el ciclo. Evita que
  -- dos toques seguidos al botón encadenen ciclos vacíos.
  if v_tc.deuda_actual = 0
     and (v_ciclo_id is null
          or not exists (
            select 1 from transacciones
             where ciclo_id = v_ciclo_id
               and tipo = 'gasto_tc'
          )) then
    return;
  end if;

  -- Se capturan ANTES de cerrarlos, para migrar solo el reparto de las filas
  -- que este cierre arrastra (y que un segundo cierre sea idempotente).
  select coalesce(array_agg(id), '{}')
    into v_ciclos_cerr
    from ciclos_tc
   where tarjeta_id = p_tarjeta_id
     and user_id = v_uid
     and estado = 'abierto';

  -- `cerrado_at` es el momento REAL del cierre, y es lo que vuelve
  -- reproducible la historia de la deuda: sin él no se sabe si un cargo entró
  -- antes o después de que su monto pasara al bucket anterior. `clock_timestamp()`
  -- y no `now()`: `now()` es el inicio de la transacción, y dos cierres en la
  -- misma transacción quedarían con el mismo instante y sin orden entre ellos.
  update ciclos_tc
     set estado = 'cerrado',
         saldo_final = v_tc.deuda_actual,
         cerrado_at = clock_timestamp()
   where tarjeta_id = p_tarjeta_id
     and user_id = v_uid
     and estado = 'abierto';

  update tarjetas_credito
     set deuda_ciclo_anterior = deuda_ciclo_anterior + deuda_actual,
         deuda_actual = 0
   where id = p_tarjeta_id
     and user_id = v_uid;

  -- El cierre acaba de mover estos cargos de deuda_actual a
  -- deuda_ciclo_anterior, así que su reparto guardado tiene que moverse con
  -- ellos. Sin esto, aplicado_actual apunta a un bucket donde el monto ya no
  -- está y al eliminar el cargo la reversión resta del bucket equivocado
  -- (era la vía por la que D1 seguía siendo alcanzable tras un cierre).
  perform set_config('vorta.reparto_manual', 'on', true);
  update transacciones
     set aplicado_ciclo_anterior = coalesce(aplicado_ciclo_anterior, 0) + aplicado_actual,
         aplicado_actual         = 0
   where tarjeta_id = p_tarjeta_id
     and user_id    = v_uid
     and tipo       = 'gasto_tc'
     and aplicado_actual is not null
     and aplicado_actual <> 0
     and ciclo_id = any(v_ciclos_cerr);
  perform set_config('vorta.reparto_manual', 'off', true);

  -- ── Sucesor: contiguo al último cierre registrado ──
  select max(fecha_cierre) into v_ultimo_cierre
    from ciclos_tc
   where tarjeta_id = p_tarjeta_id
     and user_id = v_uid;

  -- Si la tarjeta no tenía ningún ciclo, se arranca hoy en calendario
  -- Guatemala (nunca en la zona del servidor).
  v_inicio := coalesce(v_ultimo_cierre + 1,
                       (now() at time zone 'America/Guatemala')::date);

  v_cierre := dia_del_mes_clamp(v_inicio, v_tc.dia_cierre);
  if v_cierre <= v_inicio then
    v_cierre := dia_del_mes_clamp(
      (date_trunc('month', v_inicio::timestamp) + interval '1 month')::date,
      v_tc.dia_cierre
    );
  end if;

  if v_tc.dia_pago > v_tc.dia_cierre then
    v_pago := dia_del_mes_clamp(v_cierre, v_tc.dia_pago);
  else
    v_pago := dia_del_mes_clamp(
      (date_trunc('month', v_cierre::timestamp) + interval '1 month')::date,
      v_tc.dia_pago
    );
  end if;

  insert into ciclos_tc (
    tarjeta_id, user_id, fecha_inicio, fecha_cierre, fecha_pago, estado
  )
  values (p_tarjeta_id, v_uid, v_inicio, v_cierre, v_pago, 'abierto')
  on conflict (tarjeta_id, fecha_inicio) do nothing;
end;
$$;

-- ── 6. Apple Pay: lo pagado en dólares o euros, al lado en dólares ────
create or replace function registrar_pago_atajo(
  p_clave_hash text,
  p_centavos   bigint,
  p_comercio   text,
  p_tarjeta    text,
  -- La moneda del importe como la leyó /api/atajo del texto ("Q45.00" →
  -- 'GTQ', "US$45.00" → 'USD', "L45.00" → 'HNL'), '$' si traía un "$" a secas
  -- (ambiguo: lo resuelve el perfil), o null si no traía símbolo. SIN default:
  -- un default haría ambigua la versión de 4 parámetros de abajo.
  p_moneda     text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid        uuid;
  v_perfil     record;
  v_hoy        date;
  v_comercio   text := left(coalesce(nullif(btrim(p_comercio), ''), 'Apple Pay'), 200);
  v_tarjeta    text := left(btrim(coalesce(p_tarjeta, '')), 80);
  v_map        record;
  v_destino    text;
  v_categoria  text;
  v_tc         record;
  v_ciclo      uuid;
  v_ultimo     date;
  v_inicio     date;
  v_cierre     date;
  v_pago       date;
  v_txn        uuid;
  v_centavos   bigint := p_centavos;   -- el monto ya en la moneda del destino
  v_moneda_dest text;                  -- la columna: 'GTQ' (= la del perfil), 'USD' o 'EUR'
  v_iso_dest   text;                   -- la misma, como código ISO
  v_moneda_imp text;                   -- la del importe, como código ISO (o null)
  v_tasa_imp   numeric;                -- centavos del perfil por 1 unidad del importe
  v_tasa_dest  numeric;                -- ídem, de la moneda destino
  v_convertido boolean := false;
  v_lado       record;                 -- el lado en dólares de una tarjeta bimoneda
begin
  if p_centavos is null or p_centavos <= 0 or p_centavos > 1000000000000 then
    return jsonb_build_object('ok', false, 'codigo', 'monto_invalido');
  end if;

  update atajo_claves set ultimo_uso = now()
   where clave_hash = p_clave_hash
  returning user_id into v_uid;
  if v_uid is null then
    return jsonb_build_object('ok', false, 'codigo', 'clave_invalida');
  end if;

  select moneda, locale, zona_horaria, tipo_cambio_usd, tipo_cambio_eur into v_perfil from profiles where user_id = v_uid;
  if not found then
    return jsonb_build_object('ok', false, 'codigo', 'sin_perfil');
  end if;
  v_hoy := (now() at time zone v_perfil.zona_horaria)::date;

  if v_tarjeta = '' then
    return jsonb_build_object('ok', false, 'codigo', 'sin_tarjeta');
  end if;

  select m.cuenta_id, m.tarjeta_id, c.nombre as cuenta, c.activa as cuenta_activa, c.moneda as cuenta_moneda,
         t.nombre as tc, t.activa as tc_activa, t.dia_cierre, t.dia_pago, t.moneda as tc_moneda
    into v_map
    from atajo_tarjetas m
    left join cuentas c on c.id = m.cuenta_id
    left join tarjetas_credito t on t.id = m.tarjeta_id
   where m.user_id = v_uid and lower(m.nombre_wallet) = lower(v_tarjeta);
  if not found then
    insert into atajo_tarjetas (user_id, nombre_wallet) values (v_uid, v_tarjeta)
      on conflict do nothing;
    return jsonb_build_object('ok', false, 'codigo', 'tarjeta_sin_asignar', 'tarjeta', v_tarjeta);
  end if;
  if v_map.cuenta_id is null and v_map.tarjeta_id is null then
    return jsonb_build_object('ok', false, 'codigo', 'tarjeta_sin_asignar', 'tarjeta', v_tarjeta);
  end if;
  if (v_map.cuenta_id is not null and not v_map.cuenta_activa)
     or (v_map.tarjeta_id is not null and not v_map.tc_activa) then
    return jsonb_build_object('ok', false, 'codigo', 'destino_inactivo', 'tarjeta', v_tarjeta);
  end if;
  v_destino := coalesce(v_map.cuenta, v_map.tc);

  -- Un "$" a secas es dólares, salvo en un perfil cuya moneda también se
  -- escribe así (MONEDAS_SOPORTADAS): en México "$45.00" son pesos.
  v_moneda_imp := case when p_moneda = '$'
                       then case when v_perfil.moneda in ('MXN', 'DOP') then v_perfil.moneda else 'USD' end
                       else nullif(upper(btrim(p_moneda)), '') end;

  -- Una tarjeta bimoneda (migración 20261206000000) cobra lo que se pagó en
  -- moneda extranjera en su saldo en dólares: ahí va, a su lado en dólares (un
  -- pago en euros, convertido a dólares abajo). En la moneda del perfil o sin
  -- símbolo, a la tarjeta. Una moneda sin tipo de cambio (lempiras) también
  -- se queda en la tarjeta, tal cual: en el lado se registraría como dólares.
  if v_map.tarjeta_id is not null
     and v_moneda_imp is distinct from v_perfil.moneda
     and v_moneda_imp in ('USD', 'EUR') then
    select id, dia_cierre, dia_pago, moneda
      into v_lado
      from tarjetas_credito
     where tarjeta_principal_id = v_map.tarjeta_id
       and user_id = v_uid
       and moneda = 'USD'
       and activa;
    if found then
      v_map.tarjeta_id := v_lado.id;
      v_map.dia_cierre := v_lado.dia_cierre;
      v_map.dia_pago   := v_lado.dia_pago;
      v_map.tc_moneda  := v_lado.moneda;
    end if;
  end if;

  -- El importe viene en la moneda del pago; el movimiento va en la de la
  -- cuenta (o tarjeta) destino. Si difieren, se convierte con el tipo de
  -- cambio del perfil — el mismo que usa la app para sumar.
  v_moneda_dest := coalesce(case when v_map.cuenta_id is not null then v_map.cuenta_moneda else v_map.tc_moneda end, 'GTQ');
  v_iso_dest := case when v_moneda_dest in ('USD', 'EUR') then v_moneda_dest else v_perfil.moneda end;
  -- Centavos de la moneda del perfil por una unidad de cada moneda, como
  -- tiposCambioDe en finanzas.ts: la del perfil vale 100. Una moneda sin tipo
  -- de cambio (un pago en lempiras) queda en null: se registra tal cual y la
  -- respuesta lo dice (`moneda_importe`), para que el atajo avise.
  v_tasa_imp := case v_moneda_imp when v_perfil.moneda then 100
                  when 'USD' then v_perfil.tipo_cambio_usd when 'EUR' then v_perfil.tipo_cambio_eur end;
  v_tasa_dest := case v_iso_dest when v_perfil.moneda then 100
                   when 'USD' then v_perfil.tipo_cambio_usd when 'EUR' then v_perfil.tipo_cambio_eur end;
  if v_tasa_imp is not null and v_moneda_imp <> v_iso_dest then
    if coalesce(v_tasa_imp, 0) <= 0 or coalesce(v_tasa_dest, 0) <= 0 then
      return jsonb_build_object('ok', false, 'codigo', 'sin_tipo_cambio');
    end if;
    -- Un solo redondeo, como convertirMoneda: de dólares a euros no pasa por
    -- quetzales redondeados.
    v_centavos := round(p_centavos * v_tasa_imp / v_tasa_dest);
    v_convertido := true;
    if v_centavos <= 0 then
      return jsonb_build_object('ok', false, 'codigo', 'monto_invalido');
    end if;
  end if;

  -- El atajo reintentó (o se disparó dos veces): no se duplica.
  if exists (
    select 1 from transacciones
     where user_id = v_uid
       and descripcion = v_comercio
       and cantidad = -v_centavos
       and (cuenta_id = v_map.cuenta_id or tarjeta_id = v_map.tarjeta_id)
       and created_at > now() - interval '2 minutes'
  ) then
    return jsonb_build_object('ok', true, 'codigo', 'duplicado', 'centavos', v_centavos,
      'moneda', v_iso_dest,
      'locale', v_perfil.locale, 'destino', v_destino);
  end if;

  select categoria into v_categoria
    from transacciones
   where user_id = v_uid
     and tipo in ('gasto', 'gasto_tc')
     and lower(descripcion) = lower(v_comercio)
   order by created_at desc
   limit 1;
  v_categoria := coalesce(v_categoria, 'Otros');

  if v_map.cuenta_id is not null then
    insert into transacciones (user_id, cuenta_id, fecha, cantidad, descripcion, categoria, tipo, notas)
    values (v_uid, v_map.cuenta_id, v_hoy, -v_centavos, v_comercio, v_categoria, 'gasto',
            'Apple Pay · ' || v_tarjeta)
    returning id into v_txn;
  else
    select id into v_ciclo
      from ciclos_tc
     where tarjeta_id = v_map.tarjeta_id and user_id = v_uid and estado = 'abierto'
     order by fecha_inicio desc
     limit 1;

    if v_ciclo is null then
      -- Mismo sucesor que cerrar_ciclo_tc: contiguo al último cierre, o desde hoy.
      select max(fecha_cierre) into v_ultimo
        from ciclos_tc where tarjeta_id = v_map.tarjeta_id and user_id = v_uid;
      v_inicio := coalesce(v_ultimo + 1, v_hoy);
      v_cierre := dia_del_mes_clamp(v_inicio, v_map.dia_cierre);
      if v_cierre <= v_inicio then
        v_cierre := dia_del_mes_clamp(
          (date_trunc('month', v_inicio::timestamp) + interval '1 month')::date, v_map.dia_cierre);
      end if;
      if v_map.dia_pago > v_map.dia_cierre then
        v_pago := dia_del_mes_clamp(v_cierre, v_map.dia_pago);
      else
        v_pago := dia_del_mes_clamp(
          (date_trunc('month', v_cierre::timestamp) + interval '1 month')::date, v_map.dia_pago);
      end if;
      insert into ciclos_tc (tarjeta_id, user_id, fecha_inicio, fecha_cierre, fecha_pago, estado)
      values (v_map.tarjeta_id, v_uid, v_inicio, v_cierre, v_pago, 'abierto')
      on conflict (tarjeta_id, fecha_inicio) do nothing;

      select id into v_ciclo
        from ciclos_tc
       where tarjeta_id = v_map.tarjeta_id and user_id = v_uid and estado = 'abierto'
       order by fecha_inicio desc
       limit 1;
      if v_ciclo is null then
        raise exception 'No se pudo abrir un ciclo para la tarjeta %', v_map.tarjeta_id;
      end if;
    end if;

    insert into transacciones (user_id, tarjeta_id, ciclo_id, fecha, cantidad, descripcion, categoria, tipo, notas)
    values (v_uid, v_map.tarjeta_id, v_ciclo, v_hoy, -v_centavos, v_comercio, v_categoria, 'gasto_tc',
            'Apple Pay · ' || v_tarjeta)
    returning id into v_txn;
  end if;

  -- La persona elige la categoría en la app (la sugerida ya quedó puesta).
  insert into pagos_por_categorizar (transaccion_id, user_id) values (v_txn, v_uid);

  return jsonb_build_object('ok', true, 'codigo', 'registrado', 'centavos', v_centavos,
    'moneda', v_iso_dest,
    'locale', v_perfil.locale,
    'categoria', v_categoria, 'destino', v_destino, 'por_categorizar', true,
    -- En qué moneda vino el importe (null si sin símbolo): si no es la del
    -- destino y no se pudo convertir, el atajo avisa que quedó tal cual.
    'moneda_importe', v_moneda_imp)
    -- Si hubo conversión, también lo que se pagó, para que el atajo lo muestre.
    || case when v_convertido
            then jsonb_build_object('centavos_original', p_centavos, 'moneda_original', v_moneda_imp)
            else '{}'::jsonb end;
end;
$$;
