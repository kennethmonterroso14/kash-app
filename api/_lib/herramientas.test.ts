// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HERRAMIENTAS, type Contexto } from './herramientas.js'
import { ErrorHerramienta } from './validacion.js'
import { baseFalsa } from './baseFalsa.js'

const YO = 'u1'
const herramienta = (n: string) => HERRAMIENTAS.find(h => h.nombre === n)!

function mundo(opciones: {
  fallaInsert?: boolean; permiso?: boolean; rlsBloqueaModificar?: boolean; columnasFaltantes?: Record<string, string[]>
} = {}) {
  const tablas = {
    profiles: [{
      user_id: YO, nombre: 'Ana', moneda: 'GTQ', locale: 'es-GT', zona_horaria: 'America/Guatemala',
      tipo_cambio_usd: 775, tipo_cambio_eur: 890, ia_puede_editar: opciones.permiso ?? false,
    }],
    pagos_recurrentes: [] as Record<string, unknown>[],
    cuentas: [
      { id: 'c1', user_id: YO, nombre: 'BI Ahorros', tipo: 'ahorro', saldo: 100000, activa: true },
      { id: 'c2', user_id: YO, nombre: 'Efectivo', tipo: 'efectivo', saldo: 5000, activa: true },
      { id: 'vieja', user_id: YO, nombre: 'Cerrada', tipo: 'otro', saldo: 0, activa: false },
      { id: 'ajena', user_id: 'u2', nombre: 'De otro', tipo: 'ahorro', saldo: 999, activa: true },
    ],
    categorias_usuario: [{ user_id: YO, nombre: 'Mascotas', tipo: 'gasto' }],
    tarjetas_credito: [] as Record<string, unknown>[],
    transacciones: [
      { id: 't1', user_id: YO, cuenta_id: 'c1', fecha: '2026-09-10', cantidad: -2500, descripcion: 'Café', categoria: 'Comida/Restaurantes', tipo: 'gasto' },
      { id: 't2', user_id: YO, cuenta_id: 'c1', fecha: '2026-09-01', cantidad: 800000, descripcion: 'Salario', categoria: 'Ingreso', tipo: 'ingreso' },
      { id: 't3', user_id: YO, cuenta_id: null, tarjeta_id: 'tc1', fecha: '2026-09-12', cantidad: -10000, descripcion: 'Súper', categoria: 'Supermercado', tipo: 'gasto_tc' },
      { id: 't4', user_id: YO, cuenta_id: 'c1', fecha: '2026-09-15', cantidad: -50000, descripcion: 'Pago TC', categoria: 'Pago Deudas', tipo: 'pago_tc' },
      { id: 'tx', user_id: 'u2', cuenta_id: 'ajena', fecha: '2026-09-10', cantidad: -1, descripcion: 'x', categoria: 'Otros', tipo: 'gasto' },
    ] as Record<string, unknown>[],
  }
  const { db, insertados } = baseFalsa(tablas, opciones)
  const ctx: Contexto = { db, userId: YO }
  return { tablas, insertados, ctx }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-09-24T18:00:00Z'))   // 12:00 en Guatemala
})

describe('obtener_contexto', () => {
  it('trae solo las cuentas activas propias, las categorías fusionadas y la fecha de hoy en la zona', async () => {
    const { ctx } = mundo()
    const r = await herramienta('obtener_contexto').ejecutar(ctx, {}) as {
      perfil: { hoy: string }; cuentas: { id: string; saldo: number }[]; categorias: { gasto: string[] }
    }
    expect(r.perfil.hoy).toBe('2026-09-24')
    expect(r.cuentas.map(c => c.id)).toEqual(['c1', 'c2'])
    expect(r.cuentas[0].saldo).toBe(1000)
    expect(r.categorias.gasto).toContain('Mascotas')
  })
})

describe('resumen_mes', () => {
  it('usa las reglas de la app: gasto_tc es gasto, pago_tc no', async () => {
    const { ctx } = mundo()
    const r = await herramienta('resumen_mes').ejecutar(ctx, { mes: '2026-09' }) as {
      ingresos: number; gastos: number; neto: number
    }
    expect(r.ingresos).toBe(8000)
    expect(r.gastos).toBe(125)   // 25 café + 100 súper con tarjeta; el pago de TC no
    expect(r.neto).toBe(7875)
  })
})

describe('listar_movimientos', () => {
  it('lista el mes pedido, con montos en unidades y nombre de cuenta, sin filas de otros', async () => {
    const { ctx } = mundo()
    const r = await herramienta('listar_movimientos').ejecutar(ctx, { mes: '2026-09', cuenta_id: 'c1' }) as {
      movimientos: { id: string; monto: number; cuenta?: string }[]
    }
    expect(r.movimientos.map(m => m.id).sort()).toEqual(['t1', 't2', 't4'])
    expect(r.movimientos.find(m => m.id === 't1')).toMatchObject({ monto: -25, cuenta: 'BI Ahorros' })
  })
})

describe('registrar_movimientos', () => {
  const gasto = { cuenta_id: 'c1', tipo: 'gasto', monto: 25, descripcion: 'Café', fecha: '2026-09-10', categoria: 'Comida/Restaurantes' }

  it('inserta con el signo del tipo y omite lo ya registrado', async () => {
    const { ctx, insertados, tablas } = mundo()
    const r = await herramienta('registrar_movimientos').ejecutar(ctx, {
      movimientos: [
        gasto,   // ya estaba (t1)
        { cuenta_id: 'c1', tipo: 'gasto', monto: 12.5, descripcion: 'Croquetas', categoria: 'Mascotas' },
        { cuenta_id: 'c2', tipo: 'ingreso', monto: 100, descripcion: 'Venta', fecha: '2026-09-20' },
      ],
    }) as { registrados: number; omitidos_por_duplicado: { indice: number }[] }
    expect(r.registrados).toBe(2)
    expect(r.omitidos_por_duplicado.map(d => d.indice)).toEqual([0])
    expect(insertados.transacciones).toEqual([
      expect.objectContaining({ user_id: YO, cuenta_id: 'c1', cantidad: -1250, fecha: '2026-09-24', categoria: 'Mascotas' }),
      expect.objectContaining({ user_id: YO, cuenta_id: 'c2', cantidad: 10000, categoria: 'Otros', tipo: 'ingreso' }),
    ])
    expect(insertados.transacciones.some(t => 'indice' in t)).toBe(false)
    expect(tablas.cuentas.find(c => c.id === 'c2')!.saldo).toBe(15000)
  })

  it('con omitir_duplicados: false registra aunque se repita', async () => {
    const { ctx } = mundo()
    const r = await herramienta('registrar_movimientos').ejecutar(ctx, { movimientos: [gasto], omitir_duplicados: false }) as { registrados: number }
    expect(r.registrados).toBe(1)
  })

  it('es todo o nada: una fila inválida no deja registrar ninguna y dice qué corregir', async () => {
    const { ctx, insertados } = mundo()
    const intento = herramienta('registrar_movimientos').ejecutar(ctx, {
      movimientos: [
        { ...gasto, descripcion: 'Válido' },
        { ...gasto, categoria: 'Inventada' },
        { ...gasto, cuenta_id: 'ajena' },
        { ...gasto, cuenta_id: 'vieja' },
        { ...gasto, fecha: '2026-10-01' },
        { ...gasto, tipo: 'gasto_tc' },
      ],
    })
    await expect(intento).rejects.toThrow(ErrorHerramienta)
    const msg = await intento.catch((e: Error) => e.message)
    expect(msg).toMatch(/movimientos\[1\]\.categoria/)
    expect(msg).toMatch(/movimientos\[2\]\.cuenta_id/)
    expect(msg).toMatch(/movimientos\[3\]\.cuenta_id/)
    expect(msg).toMatch(/movimientos\[4\]\.fecha/)
    expect(msg).toMatch(/movimientos\[5\]\.tipo/)
    expect(msg).toMatch(/Mascotas/)
    expect(insertados.transacciones).toBeUndefined()
  })

  it('un fallo de la base no filtra el texto de Postgres', async () => {
    const { ctx } = mundo({ fallaInsert: true })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(herramienta('registrar_movimientos').ejecutar(ctx, { movimientos: [{ ...gasto, descripcion: 'Nuevo' }] }))
      .rejects.toThrow(/No se pudo registrar los movimientos \(no se registró ninguno\)/)
  })
})

describe('transferir', () => {
  it('inserta las dos patas como en la app', async () => {
    const { ctx, insertados } = mundo()
    await herramienta('transferir').ejecutar(ctx, { desde_cuenta_id: 'c1', hacia_cuenta_id: 'c2', monto: 50 })
    expect(insertados.transacciones).toEqual([
      expect.objectContaining({ cuenta_id: 'c1', cantidad: -5000, tipo: 'ajuste', categoria: 'Transferencia' }),
      expect.objectContaining({ cuenta_id: 'c2', cantidad: 5000, tipo: 'ajuste', categoria: 'Transferencia' }),
    ])
  })
  it('no a la misma cuenta', async () => {
    const { ctx } = mundo()
    await expect(herramienta('transferir').ejecutar(ctx, { desde_cuenta_id: 'c1', hacia_cuenta_id: 'c1', monto: 5 }))
      .rejects.toThrow(/misma/)
  })
})

describe('crear_cuenta', () => {
  it('crea en 0 y pone el saldo con un ajuste', async () => {
    const { ctx, insertados } = mundo()
    const r = await herramienta('crear_cuenta').ejecutar(ctx, { nombre: 'Banrural', saldo_inicial: 300 }) as {
      cuenta: { nombre: string; saldo: number }
    }
    expect(insertados.cuentas).toEqual([expect.objectContaining({ nombre: 'Banrural', saldo: 0, tipo: 'ahorro' })])
    expect(insertados.transacciones).toEqual([expect.objectContaining({ cantidad: 30000, tipo: 'ajuste' })])
    expect(r.cuenta).toMatchObject({ nombre: 'Banrural', saldo: 300 })
  })
  it('no duplica una cuenta activa con el mismo nombre', async () => {
    const { ctx, insertados } = mundo()
    await expect(herramienta('crear_cuenta').ejecutar(ctx, { nombre: ' bi ahorros ' })).rejects.toThrow(/Ya tienes/)
    expect(insertados.cuentas).toBeUndefined()
  })
})

describe('fijar_saldo_cuenta', () => {
  it('registra la diferencia contra el saldo de la base', async () => {
    const { ctx, insertados, tablas } = mundo()
    const r = await herramienta('fijar_saldo_cuenta').ejecutar(ctx, { cuenta_id: 'c1', saldo: 1250.5 }) as { ajuste: number }
    expect(r.ajuste).toBe(250.5)
    expect(insertados.transacciones).toEqual([expect.objectContaining({ cantidad: 25050, tipo: 'ajuste', categoria: 'Ajuste de cuenta' })])
    expect(tablas.cuentas.find(c => c.id === 'c1')!.saldo).toBe(125050)
  })
  it('sin diferencia no escribe', async () => {
    const { ctx, insertados } = mundo()
    const r = await herramienta('fijar_saldo_cuenta').ejecutar(ctx, { cuenta_id: 'c1', saldo: 1000 }) as { sin_cambios?: boolean }
    expect(r.sin_cambios).toBe(true)
    expect(insertados.transacciones).toBeUndefined()
  })
})

describe('editar y borrar: solo con el permiso de la persona', () => {
  const casos: [string, Record<string, unknown>][] = [
    ['editar_movimiento', { id: 't1', descripcion: 'x' }],
    ['borrar_movimientos', { ids: ['t1'] }],
    ['editar_cuenta', { cuenta_id: 'c2', nombre: 'Caja' }],
    ['eliminar_cuenta', { cuenta_id: 'c2' }],
  ]
  it.each(casos)('%s sin permiso no toca nada y dice cómo activarlo', async (nombre, args) => {
    const { ctx, tablas } = mundo()
    const antes = JSON.stringify(tablas)
    await expect(herramienta(nombre).ejecutar(ctx, args)).rejects.toThrow(/Ajustes → Asistentes de IA/)
    expect(JSON.stringify(tablas)).toBe(antes)
  })

  it('si RLS rechaza aunque el perfil diga que sí (se apagó en el medio), no finge que editó', async () => {
    const { ctx } = mundo({ permiso: true, rlsBloqueaModificar: true })
    await expect(herramienta('editar_movimiento').ejecutar(ctx, { id: 't1', descripcion: 'x' })).rejects.toThrow(/desactivó/)
    await expect(herramienta('borrar_movimientos').ejecutar(ctx, { ids: ['t1'] })).rejects.toThrow(/desactivó/)
  })

  it('las borrar son destructivas para el cliente; editar no', () => {
    expect(herramienta('borrar_movimientos').destructiva).toBe(true)
    expect(herramienta('eliminar_cuenta').destructiva).toBe(true)
    expect(herramienta('editar_movimiento').destructiva).toBeUndefined()
  })
})

describe('editar_movimiento', () => {
  it('cambia monto y categoría con el signo del tipo, y el saldo se ajusta', async () => {
    const { ctx, tablas } = mundo({ permiso: true })
    await herramienta('editar_movimiento').ejecutar(ctx, { id: 't1', monto: 30, categoria: 'Mascotas' })
    expect(tablas.transacciones.find(t => t.id === 't1')).toMatchObject({ cantidad: -3000, categoria: 'Mascotas' })
    expect(tablas.cuentas.find(c => c.id === 'c1')!.saldo).toBe(100000 - 500)
  })
  it('no edita tarjetas ni el monto de un ajuste, ni movimientos ajenos', async () => {
    const { ctx } = mundo({ permiso: true })
    await expect(herramienta('editar_movimiento').ejecutar(ctx, { id: 't3', descripcion: 'x' })).rejects.toThrow(/tarjeta/)
    await expect(herramienta('editar_movimiento').ejecutar(ctx, { id: 'tx', descripcion: 'x' })).rejects.toThrow(/no es uno de tus/)
  })
})

describe('borrar_movimientos', () => {
  it('borra todos o ninguno, y revierte el saldo', async () => {
    const { ctx, tablas } = mundo({ permiso: true })
    await expect(herramienta('borrar_movimientos').ejecutar(ctx, { ids: ['t1', 'tx'] })).rejects.toThrow(/No se borró nada/)
    await expect(herramienta('borrar_movimientos').ejecutar(ctx, { ids: ['t1', 't3'] })).rejects.toThrow(/tarjeta/)
    expect(tablas.transacciones).toHaveLength(5)
    const r = await herramienta('borrar_movimientos').ejecutar(ctx, { ids: ['t1', 't1'] }) as { borrados: number }
    expect(r.borrados).toBe(1)
    expect(tablas.transacciones.some(t => t.id === 't1')).toBe(false)
    expect(tablas.cuentas.find(c => c.id === 'c1')!.saldo).toBe(102500)
  })
})

describe('editar_cuenta', () => {
  it('renombra, pero no a un nombre que ya existe', async () => {
    const { ctx, tablas } = mundo({ permiso: true })
    await expect(herramienta('editar_cuenta').ejecutar(ctx, { cuenta_id: 'c2', nombre: 'bi ahorros' })).rejects.toThrow(/Ya tienes/)
    await herramienta('editar_cuenta').ejecutar(ctx, { cuenta_id: 'c2', nombre: 'Caja chica', tipo: 'efectivo' })
    expect(tablas.cuentas.find(c => c.id === 'c2')).toMatchObject({ nombre: 'Caja chica' })
  })
})

describe('eliminar_cuenta', () => {
  it('con saldo se niega y dice qué hacer', async () => {
    const { ctx } = mundo({ permiso: true })
    await expect(herramienta('eliminar_cuenta').ejecutar(ctx, { cuenta_id: 'c2' })).rejects.toThrow(/Q50\.00/)
  })
  it('con movimientos y en cero, archiva', async () => {
    const { ctx, tablas } = mundo({ permiso: true })
    const c1 = tablas.cuentas.find(c => c.id === 'c1')!
    c1.saldo = 0
    const r = await herramienta('eliminar_cuenta').ejecutar(ctx, { cuenta_id: 'c1' }) as { resultado: string }
    expect(r.resultado).toBe('archivada')
    expect(c1.activa).toBe(false)
  })
  it('vacía y en cero, la borra', async () => {
    const { ctx, tablas } = mundo({ permiso: true })
    tablas.cuentas.push({ id: 'c9', user_id: YO, nombre: 'Nueva', tipo: 'ahorro', saldo: 0, activa: true })
    const r = await herramienta('eliminar_cuenta').ejecutar(ctx, { cuenta_id: 'c9' }) as { resultado: string }
    expect(r.resultado).toBe('borrada')
    expect(tablas.cuentas.some(c => c.id === 'c9')).toBe(false)
  })
})

describe('cuentas en dólares', () => {
  /** El mundo de siempre más una cuenta en dólares con US$100 y un ingreso de US$100 en septiembre. */
  function conDolares(opciones: Parameters<typeof mundo>[0] = {}) {
    const m = mundo(opciones)
    m.tablas.cuentas.push({ id: 'usd', user_id: YO, nombre: 'BI Dólares', tipo: 'ahorro', saldo: 10000, activa: true, moneda: 'USD' } as never)
    m.tablas.transacciones.push({ id: 'tu', user_id: YO, cuenta_id: 'usd', fecha: '2026-09-05', cantidad: 10000, descripcion: 'Freelance', categoria: 'Ingreso', tipo: 'ingreso' })
    return m
  }

  it('obtener_contexto da la moneda de cada cuenta y el total convertido, como el Resumen', async () => {
    const { ctx } = conDolares()
    const r = await herramienta('obtener_contexto').ejecutar(ctx, {}) as {
      perfil: { tipos_cambio?: Record<string, { valor: number; texto: string }> }
      cuentas: { id: string; moneda: string; saldo: number; saldo_texto: string }[]
      total_cuentas: number
    }
    expect(r.cuentas.find(c => c.id === 'usd')).toMatchObject({ moneda: 'USD', saldo: 100, saldo_texto: '$100.00' })
    expect(r.cuentas.find(c => c.id === 'c1')).toMatchObject({ moneda: 'GTQ', saldo_texto: 'Q1,000.00' })
    expect(r.total_cuentas).toBe(1000 + 50 + 775)   // US$100 a Q7.75
    // Solo los tipos de las monedas en uso: no hay cuentas en euros.
    expect(r.perfil.tipos_cambio).toEqual({ USD: { valor: 7.75, texto: 'Q7.75 por US$1' } })
  })

  it('listar_movimientos muestra cada monto en la moneda de su cuenta', async () => {
    const { ctx } = conDolares()
    const r = await herramienta('listar_movimientos').ejecutar(ctx, { mes: '2026-09' }) as {
      movimientos: { id: string; moneda: string; monto_texto: string }[]
    }
    expect(r.movimientos.find(m => m.id === 'tu')).toMatchObject({ moneda: 'USD', monto_texto: '$100.00' })
    expect(r.movimientos.find(m => m.id === 't3')).toMatchObject({ moneda: 'GTQ' })   // de tarjeta
  })

  it('resumen_mes suma lo de dólares convertido y lo dice', async () => {
    const { ctx } = conDolares()
    const r = await herramienta('resumen_mes').ejecutar(ctx, { mes: '2026-09' }) as { ingresos: number; nota?: string }
    expect(r.ingresos).toBe(8000 + 775)
    expect(r.nota).toMatch(/1 movimiento\(s\) en otra moneda se convirtieron a GTQ \(Q7\.75 por US\$1\)/)
  })

  it('un cargo al saldo en dólares de una bimoneda se lista y se suma en dólares', async () => {
    const { ctx, tablas } = conDolares()
    tablas.tarjetas_credito.push(
      { id: 'tc1', user_id: YO, nombre: 'Visa', moneda: 'GTQ' },
      { id: 'tc1-usd', user_id: YO, nombre: 'Visa', moneda: 'USD', tarjeta_principal_id: 'tc1' },
    )
    tablas.transacciones.push({ id: 't5', user_id: YO, cuenta_id: null, tarjeta_id: 'tc1-usd', fecha: '2026-09-20', cantidad: -1500, descripcion: 'Steam', categoria: 'Entretenimiento', tipo: 'gasto_tc' })
    const l = await herramienta('listar_movimientos').ejecutar(ctx, { mes: '2026-09' }) as {
      movimientos: { id: string; moneda: string; monto: number; tarjeta?: string }[]
    }
    expect(l.movimientos.find(m => m.id === 't5')).toMatchObject({ moneda: 'USD', monto: -15, tarjeta: 'Visa (saldo en dólares)' })
    expect(l.movimientos.find(m => m.id === 't3')).toMatchObject({ moneda: 'GTQ', tarjeta: 'Visa' })
    const r = await herramienta('resumen_mes').ejecutar(ctx, { mes: '2026-09' }) as { gastos: number; nota?: string }
    expect(r.gastos).toBe(25 + 100 + 116.25)   // Café, Súper y US$15 a Q7.75
    expect(r.nota).toMatch(/^2 movimiento\(s\) en otra moneda/)
  })

  it('transferir entre monedas convierte lo que llega, o usa lo que dijo el banco', async () => {
    const { ctx, insertados } = conDolares()
    const r = await herramienta('transferir').ejecutar(ctx, { desde_cuenta_id: 'c1', hacia_cuenta_id: 'usd', monto: 775 }) as {
      recibido_texto: string
    }
    expect(insertados.transacciones).toEqual([
      expect.objectContaining({ cuenta_id: 'c1', cantidad: -77500 }),
      expect.objectContaining({ cuenta_id: 'usd', cantidad: 10000 }),
    ])
    expect(r.recibido_texto).toBe('$100.00')

    await herramienta('transferir').ejecutar(ctx, { desde_cuenta_id: 'usd', hacia_cuenta_id: 'c2', monto: 10, monto_recibido: 76.5 })
    expect(insertados.transacciones.slice(2)).toEqual([
      expect.objectContaining({ cuenta_id: 'usd', cantidad: -1000 }),
      expect.objectContaining({ cuenta_id: 'c2', cantidad: 7650 }),
    ])
    await expect(herramienta('transferir').ejecutar(ctx, { desde_cuenta_id: 'c1', hacia_cuenta_id: 'c2', monto: 5, monto_recibido: 6 }))
      .rejects.toThrow(/monedas distintas/)
  })

  it('crear_cuenta en dólares manda la moneda; en la del perfil no manda la columna', async () => {
    const { ctx, insertados } = mundo()
    const r = await herramienta('crear_cuenta').ejecutar(ctx, { nombre: 'Ahorro USD', moneda: 'usd', saldo_inicial: 50 }) as {
      cuenta: { moneda: string; saldo_texto?: string }
    }
    expect(insertados.cuentas[0]).toMatchObject({ nombre: 'Ahorro USD', moneda: 'USD' })
    expect(r.cuenta).toMatchObject({ moneda: 'USD', saldo_texto: '$50.00' })
    await herramienta('crear_cuenta').ejecutar(ctx, { nombre: 'Caja', moneda: 'GTQ' })
    expect(insertados.cuentas[1]).not.toHaveProperty('moneda')
    await expect(herramienta('crear_cuenta').ejecutar(ctx, { nombre: 'Yenes', moneda: 'JPY' })).rejects.toThrow(/moneda:/)
  })

  it('editar_cuenta cambia la moneda sin convertir y lo avisa', async () => {
    const { ctx, tablas } = mundo({ permiso: true })
    const r = await herramienta('editar_cuenta').ejecutar(ctx, { cuenta_id: 'c2', moneda: 'USD' }) as { aviso?: string }
    expect(tablas.cuentas.find(c => c.id === 'c2')).toMatchObject({ moneda: 'USD', saldo: 5000 })
    expect(r.aviso).toMatch(/Q50\.00 ahora se lee \$50\.00/)
  })

  it('fijar_saldo_cuenta escribe en la moneda de la cuenta', async () => {
    const { ctx, insertados } = conDolares()
    const r = await herramienta('fijar_saldo_cuenta').ejecutar(ctx, { cuenta_id: 'usd', saldo: 120 }) as { saldo_nuevo_texto: string }
    expect(r.saldo_nuevo_texto).toBe('$120.00')
    expect(insertados.transacciones).toEqual([expect.objectContaining({ cuenta_id: 'usd', cantidad: 2000 })])
  })

  it('sin la migración todo sigue funcionando en la moneda del perfil, y dólares se niega con claridad', async () => {
    const { ctx, insertados } = mundo({ permiso: true, columnasFaltantes: { cuentas: ['moneda'] } })
    const r = await herramienta('obtener_contexto').ejecutar(ctx, {}) as { cuentas: { moneda: string }[] }
    expect(r.cuentas.map(c => c.moneda)).toEqual(['GTQ', 'GTQ'])
    const l = await herramienta('listar_movimientos').ejecutar(ctx, { mes: '2026-09' }) as { movimientos: unknown[] }
    expect(l.movimientos).toHaveLength(4)
    await herramienta('crear_cuenta').ejecutar(ctx, { nombre: 'Caja' })
    expect(insertados.cuentas).toHaveLength(1)
    await expect(herramienta('crear_cuenta').ejecutar(ctx, { nombre: 'Dólares', moneda: 'USD' })).rejects.toThrow(/no están disponibles/)
    await expect(herramienta('editar_cuenta').ejecutar(ctx, { cuenta_id: 'c2', moneda: 'USD' })).rejects.toThrow(/no están disponibles/)
  })
})

describe('cuentas en euros', () => {
  /** El mundo de siempre más €200 en efectivo y un gasto de €10 en septiembre. */
  function conEuros(opciones: Parameters<typeof mundo>[0] = {}) {
    const m = mundo(opciones)
    m.tablas.cuentas.push({ id: 'eur', user_id: YO, nombre: 'Efectivo euros', tipo: 'efectivo', saldo: 20000, activa: true, moneda: 'EUR' } as never)
    m.tablas.cuentas.push({ id: 'usd', user_id: YO, nombre: 'BI Dólares', tipo: 'ahorro', saldo: 10000, activa: true, moneda: 'USD' } as never)
    m.tablas.transacciones.push({ id: 'te', user_id: YO, cuenta_id: 'eur', fecha: '2026-09-06', cantidad: -1000, descripcion: 'Café en Madrid', categoria: 'Comida/Restaurantes', tipo: 'gasto' })
    return m
  }

  it('obtener_contexto suma los euros con su tipo y lo cita', async () => {
    const { ctx } = conEuros()
    const r = await herramienta('obtener_contexto').ejecutar(ctx, {}) as {
      perfil: { tipos_cambio: Record<string, { valor: number; texto: string }> }
      cuentas: { id: string; moneda: string; saldo_texto: string }[]
      total_cuentas: number
    }
    expect(r.cuentas.find(c => c.id === 'eur')).toMatchObject({ moneda: 'EUR', saldo_texto: '€200.00' })
    expect(r.total_cuentas).toBe(1000 + 50 + 1780 + 775)   // €200 a Q8.90 y US$100 a Q7.75
    expect(r.perfil.tipos_cambio.EUR).toEqual({ valor: 8.9, texto: 'Q8.90 por €1' })
  })

  it('resumen_mes convierte los euros y cita los dos tipos usados', async () => {
    const { ctx, tablas } = conEuros()
    tablas.transacciones.push({ id: 'tu', user_id: YO, cuenta_id: 'usd', fecha: '2026-09-07', cantidad: -1000, descripcion: 'App', categoria: 'Otros', tipo: 'gasto' })
    const r = await herramienta('resumen_mes').ejecutar(ctx, { mes: '2026-09' }) as { gastos: number; nota?: string }
    expect(r.gastos).toBe(125 + 89 + 77.5)   // lo de siempre, €10 → Q89 y US$10 → Q77.50
    expect(r.nota).toMatch(/2 movimiento\(s\).*\(Q7\.75 por US\$1; Q8\.90 por €1\)/)
  })

  it('transferir de dólares a euros pasa por la moneda del perfil con un solo redondeo', async () => {
    const { ctx, insertados } = conEuros()
    const r = await herramienta('transferir').ejecutar(ctx, { desde_cuenta_id: 'usd', hacia_cuenta_id: 'eur', monto: 100 }) as { recibido_texto: string }
    expect(insertados.transacciones).toEqual([
      expect.objectContaining({ cuenta_id: 'usd', cantidad: -10000 }),
      expect.objectContaining({ cuenta_id: 'eur', cantidad: 8708 }),   // US$100 = Q775 = €87.08
    ])
    expect(r.recibido_texto).toBe('€87.08')
  })

  it('crear_cuenta y editar_cuenta aceptan euros', async () => {
    const { ctx, insertados, tablas } = mundo({ permiso: true })
    const r = await herramienta('crear_cuenta').ejecutar(ctx, { nombre: 'Viaje', moneda: 'eur', saldo_inicial: 50 }) as {
      cuenta: { moneda: string; saldo_texto?: string }
    }
    expect(insertados.cuentas[0]).toMatchObject({ nombre: 'Viaje', moneda: 'EUR' })
    expect(r.cuenta).toMatchObject({ moneda: 'EUR', saldo_texto: '€50.00' })
    await herramienta('editar_cuenta').ejecutar(ctx, { cuenta_id: 'c2', moneda: 'EUR' })
    expect(tablas.cuentas.find(c => c.id === 'c2')).toMatchObject({ moneda: 'EUR', saldo: 5000 })
  })

  it('sin la migración de los euros el perfil se lee igual, y euros se niega con claridad', async () => {
    const { ctx, insertados } = mundo({ permiso: true, columnasFaltantes: { profiles: ['tipo_cambio_eur'] } })
    const r = await herramienta('obtener_contexto').ejecutar(ctx, {}) as { cuentas: unknown[] }
    expect(r.cuentas).toHaveLength(2)
    await expect(herramienta('crear_cuenta').ejecutar(ctx, { nombre: 'Viaje', moneda: 'EUR' })).rejects.toThrow(/euros todavía no están disponibles/)
    await expect(herramienta('editar_cuenta').ejecutar(ctx, { cuenta_id: 'c2', moneda: 'EUR' })).rejects.toThrow(/euros todavía no están disponibles/)
    // Los dólares no dependen de esa migración.
    await herramienta('crear_cuenta').ejecutar(ctx, { nombre: 'Dólares', moneda: 'USD' })
    expect(insertados.cuentas).toEqual([expect.objectContaining({ moneda: 'USD' })])
  })
})
