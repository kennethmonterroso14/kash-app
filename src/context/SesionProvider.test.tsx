import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, cleanup } from '@testing-library/react'
import { SesionProvider } from './SesionProvider'
import { useSesion } from './sesion'

/**
 * Lo que se verifica acá es el punto de la tarea 1.1: que el provider cargue
 * CADA slice una sola vez, y que el fallo de uno no tumbe a los otros.
 *
 * Se adelantó a la tarea 1.5.6 del plan a propósito: migrar doce páginas sobre
 * un provider sin probar sería construir sobre algo no verificado.
 */

// Cuenta las consultas por tabla para poder afirmar "una sola vez por slice".
const conteo: Record<string, number> = {}
// Tablas que deben fallar en un test dado.
let tablasQueFallan = new Set<string>()
// Mensaje del fallo simulado, cuando el test necesita uno específico.
let mensajeDeFallo: string | null = null
// Falla SOLO la primera consulta a profiles, con este mensaje (la columna
// opcional `acento` ausente: el provider relee sin ella).
let primerFalloPerfil: string | null = null
// El perfil no llega nunca: para ver qué pasa con lo que llegó antes que él.
let perfilColgado = false
// Falla SOLO la primera consulta a tarjetas_credito (una base sin la migración
// de las bimoneda: useTarjetas relee sin `tarjeta_principal_id`).
let primerFalloTarjetas: string | null = null

const CUENTAS = [
  { id: 'c1', nombre: 'BI Ahorros', tipo: 'ahorro', saldo: 150000, color: '#4ade80', activa: true },
  { id: 'c2', nombre: 'Efectivo', tipo: 'efectivo', saldo: 50000, color: '#fb923c', activa: true },
]

const TARJETAS = [{
  id: 't1', nombre: 'BAC Visa', banco: 'BAC', ultimos_4: '1234',
  limite_credito: 1000000, deuda_actual: 25000, deuda_ciclo_anterior: 0,
  dia_cierre: 15, dia_pago: 5, color: '#7c6af7', activa: true,
}]

const filasPorTabla: Record<string, unknown[]> = {
  profiles: [{
    nombre: 'Kenneth', moneda: 'GTQ', locale: 'es-GT', zona_horaria: 'America/Guatemala',
    tipo_cambio_usd: 775, tipo_cambio_actualizado_at: null,
  }],
  cuentas: [],
  categorias_usuario: [{ id: 'k1', nombre: 'Mascotas', tipo: 'gasto', color: '#f97316' }],
  tarjetas_credito: TARJETAS,
}

vi.mock('../lib/supabase', () => {
  // Builder encadenable: cada método devuelve `this` y la promesa se resuelve
  // al await-earlo o al llamar .then/.maybeSingle, como hace supabase-js.
  const hacerQuery = (tabla: string) => {
    conteo[tabla] = (conteo[tabla] ?? 0) + 1
    const fallaUnaVez = tabla === 'profiles' && primerFalloPerfil
    const tarjetasFallaUnaVez = tabla === 'tarjetas_credito' && primerFalloTarjetas
    const resultado = fallaUnaVez
      ? (() => { const r = { data: null, error: { message: primerFalloPerfil as string } }; primerFalloPerfil = null; return r })()
      : tarjetasFallaUnaVez
      ? (() => { const r = { data: null, error: { message: primerFalloTarjetas as string } }; primerFalloTarjetas = null; return r })()
      : tablasQueFallan.has(tabla)
      ? { data: null, error: { message: mensajeDeFallo ?? `fallo simulado en ${tabla}` } }
      : { data: filasPorTabla[tabla] ?? [], error: null }

    const q: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'order', 'limit', 'is', 'gte', 'lte', 'in', 'update', 'insert', 'delete']) {
      q[m] = () => q
    }
    q.maybeSingle = () => (tabla === 'profiles' && perfilColgado) ? new Promise(() => {}) : Promise.resolve({
      ...resultado,
      data: Array.isArray(resultado.data) ? (resultado.data[0] ?? null) : resultado.data,
    })
    q.single = q.maybeSingle
    q.then = (fn: (r: unknown) => unknown) => Promise.resolve(resultado).then(fn)
    return q
  }
  return { supabase: { from: (tabla: string) => hacerQuery(tabla) } }
})

function Sonda() {
  const s = useSesion()
  return (
    <div>
      <p data-testid="nombre">{s.perfil.nombre ?? '(sin nombre)'}</p>
      <p data-testid="moneda">{s.perfil.moneda}</p>
      <p data-testid="locale">{s.perfil.locale}</p>
      <p data-testid="zona">{s.perfil.zona_horaria}</p>
      <p data-testid="email">{s.email ?? '(sin email)'}</p>
      <p data-testid="cuentas">{s.cuentas.length}</p>
      <p data-testid="patrimonio">{s.totalPatrimonio}</p>
      <p data-testid="tipos">{Object.keys(s.tiposCambio).sort().join(',')}</p>
      <p data-testid="disponibles">{s.monedasDisponibles.join(',')}</p>
      <p data-testid="tarjetas">{s.tarjetas.length}</p>
      <p data-testid="lado">{s.tarjetas[0]?.dolares?.id ?? '-'}</p>
      <p data-testid="monedas-tarjetas">{Object.entries(s.monedasTarjetas).map(([id, m]) => `${id}:${m}`).join(',')}</p>
      <p data-testid="disponible-tc">{s.resumenTCs[0]?.resumen.disponible ?? '-'}</p>
      <p data-testid="deuda">{s.totalDeuda}</p>
      <p data-testid="bimoneda">{String(s.tarjetasBimoneda)}</p>
      <p data-testid="cat-propias">{s.categoriasPropias.length}</p>
      <p data-testid="cat-gasto-incluye">{String(s.categoriasGasto.includes('Mascotas'))}</p>
      <p data-testid="err-cuentas">{s.error.cuentas ?? '-'}</p>
      <p data-testid="err-tarjetas">{s.error.tarjetas ?? '-'}</p>
      <p data-testid="err-perfil">{s.error.perfil ?? '-'}</p>
    </div>
  )
}

beforeEach(() => {
  for (const k of Object.keys(conteo)) delete conteo[k]
  tablasQueFallan = new Set()
  mensajeDeFallo = null
  primerFalloPerfil = null
  perfilColgado = false
  primerFalloTarjetas = null
  delete document.documentElement.dataset.acento
  filasPorTabla.cuentas = CUENTAS
  filasPorTabla.tarjetas_credito = TARJETAS
  filasPorTabla.profiles = [{
    nombre: 'Kenneth', moneda: 'GTQ', locale: 'es-GT', zona_horaria: 'America/Guatemala',
    tipo_cambio_usd: 775, tipo_cambio_actualizado_at: null,
  }]
})
afterEach(() => cleanup())

describe('SesionProvider', () => {
  it('carga cada slice UNA sola vez', async () => {
    render(<SesionProvider userId="u1" email="k@test.gt"><Sonda /></SesionProvider>)
    await waitFor(() => expect(screen.getByTestId('cuentas')).toHaveTextContent('2'))

    // El punto de la tarea: antes cada página montaba su propio hook y esto
    // habría sido 6 para cuentas y categorías.
    expect(conteo.profiles).toBe(1)
    expect(conteo.cuentas).toBe(1)
    expect(conteo.categorias_usuario).toBe(1)
    expect(conteo.tarjetas_credito).toBe(1)
  })

  it('expone los datos de los cuatro slices', async () => {
    render(<SesionProvider userId="u1" email="k@test.gt"><Sonda /></SesionProvider>)
    await waitFor(() => expect(screen.getByTestId('nombre')).toHaveTextContent('Kenneth'))
    expect(screen.getByTestId('patrimonio')).toHaveTextContent('200000')
    // El email viene de auth, no de `profiles`: ahí no se guarda.
    expect(screen.getByTestId('email')).toHaveTextContent('k@test.gt')
    expect(screen.getByTestId('tarjetas')).toHaveTextContent('1')
    expect(screen.getByTestId('cat-propias')).toHaveTextContent('1')
    // Las categorías propias se mezclan con las base
    expect(screen.getByTestId('cat-gasto-incluye')).toHaveTextContent('true')
  })

  it('el fallo de un slice no tumba a los otros', async () => {
    tablasQueFallan = new Set(['tarjetas_credito'])
    render(<SesionProvider userId="u1" email="k@test.gt"><Sonda /></SesionProvider>)

    await waitFor(() => expect(screen.getByTestId('err-tarjetas')).toHaveTextContent('fallo simulado'))
    // Cuentas y perfil siguen disponibles y sin error propio
    expect(screen.getByTestId('cuentas')).toHaveTextContent('2')
    expect(screen.getByTestId('nombre')).toHaveTextContent('Kenneth')
    expect(screen.getByTestId('err-cuentas')).toHaveTextContent('-')
  })

  it('si falla el perfil NO presenta la moneda por defecto como un hecho', async () => {
    tablasQueFallan = new Set(['profiles'])
    render(<SesionProvider userId="u1" email="k@test.gt"><Sonda /></SesionProvider>)

    await waitFor(() => expect(screen.getByTestId('err-perfil')).toHaveTextContent('fallo simulado'))
    // El error queda expuesto para que la página no muestre GTQ como si fuera
    // la moneda del usuario cuando en realidad no se pudo leer.
    expect(screen.getByTestId('err-perfil')).not.toHaveTextContent('-')
  })

  it('el perfil trae la moneda, el locale y la zona que vienen de la base', async () => {
    filasPorTabla.profiles = [{
      nombre: 'Ken', moneda: 'USD', locale: 'en-US', zona_horaria: 'America/New_York',
      tipo_cambio_usd: 775, tipo_cambio_actualizado_at: null,
    }]
    render(<SesionProvider userId="u1" email="k@test.gt"><Sonda /></SesionProvider>)
    await waitFor(() => expect(screen.getByTestId('moneda')).toHaveTextContent('USD'))
    expect(screen.getByTestId('locale')).toHaveTextContent('en-US')
    expect(screen.getByTestId('zona')).toHaveTextContent('America/New_York')
    expect(screen.getByTestId('err-perfil')).toHaveTextContent('-')
  })

  it('una zona horaria inválida marca error en lugar de caer a Guatemala', async () => {
    // Adivinar la zona escribiría transacciones con la fecha equivocada, y
    // dejarla pasar haría que hoyEn() lance en render y desmonte el árbol.
    filasPorTabla.profiles = [{
      nombre: 'Ken', moneda: 'GTQ', locale: 'es-GT', zona_horaria: 'Nada/Inventado',
      tipo_cambio_usd: 775, tipo_cambio_actualizado_at: null,
    }]
    render(<SesionProvider userId="u1" email="k@test.gt"><Sonda /></SesionProvider>)
    await waitFor(() => expect(screen.getByTestId('err-perfil')).toHaveTextContent('no es válida'))
  })

  it('si falta una columna dice que hay que correr la migración', async () => {
    tablasQueFallan = new Set(['profiles'])
    mensajeDeFallo = 'column profiles.zona_horaria does not exist'
    render(<SesionProvider userId="u1" email="k@test.gt"><Sonda /></SesionProvider>)
    await waitFor(() => expect(screen.getByTestId('err-perfil')).toHaveTextContent('migración'))
  })

  it('sin la columna acento (migración sin correr) relee sin ella y el perfil carga igual', async () => {
    primerFalloPerfil = 'column profiles.acento does not exist'
    render(<SesionProvider userId="u1" email="k@test.gt"><Sonda /></SesionProvider>)
    await waitFor(() => expect(screen.getByTestId('nombre')).toHaveTextContent('Kenneth'))
    expect(screen.getByTestId('err-perfil')).toHaveTextContent('-')
    expect(conteo.profiles).toBe(2)
  })

  it('sin las columnas del euro (migración sin correr) relee sin ellas y no ofrece euros', async () => {
    primerFalloPerfil = 'column profiles.tipo_cambio_eur does not exist'
    render(<SesionProvider userId="u1" email="k@test.gt"><Sonda /></SesionProvider>)
    await waitFor(() => expect(screen.getByTestId('nombre')).toHaveTextContent('Kenneth'))
    expect(screen.getByTestId('err-perfil')).toHaveTextContent('-')
    await waitFor(() => expect(screen.getByTestId('disponibles')).toHaveTextContent(/^USD$/))
    expect(conteo.profiles).toBe(2)
  })

  it('con el tipo del euro en el perfil, el mapa trae EUR y el total convierte', async () => {
    filasPorTabla.profiles = [{
      nombre: 'Kenneth', moneda: 'GTQ', locale: 'es-GT', zona_horaria: 'America/Guatemala',
      tipo_cambio_usd: 775, tipo_cambio_actualizado_at: null, tipo_cambio_eur: 890, tipo_cambio_eur_actualizado_at: null,
    }]
    filasPorTabla.cuentas = [
      { id: 'c1', nombre: 'BI Ahorros', tipo: 'ahorro', saldo: 150000, color: '#4ade80', activa: true, moneda: 'GTQ' },
      { id: 'c2', nombre: 'Euros', tipo: 'efectivo', saldo: 10000, color: '#fb923c', activa: true, moneda: 'EUR' },
    ]
    render(<SesionProvider userId="u1" email="k@test.gt"><Sonda /></SesionProvider>)
    await waitFor(() => expect(screen.getByTestId('disponibles')).toHaveTextContent(/^USD,EUR$/))
    expect(screen.getByTestId('tipos')).toHaveTextContent(/^EUR,GTQ,USD$/)
    // Q1,500 + €100 a Q8.90.
    await waitFor(() => expect(screen.getByTestId('patrimonio')).toHaveTextContent('239000'))
  })

  it('si las cuentas llegan antes que el perfil, una en euros suma con el tipo por defecto y no rompe', async () => {
    // Con el perfil por defecto sin tipo del euro, el total lanzaba en render
    // y la pantalla entera caía en el ErrorBoundary.
    perfilColgado = true
    filasPorTabla.cuentas = [
      { id: 'c1', nombre: 'BI Ahorros', tipo: 'ahorro', saldo: 150000, color: '#4ade80', activa: true, moneda: 'GTQ' },
      { id: 'c2', nombre: 'Euros', tipo: 'efectivo', saldo: 10000, color: '#fb923c', activa: true, moneda: 'EUR' },
    ]
    render(<SesionProvider userId="u1" email="k@test.gt"><Sonda /></SesionProvider>)
    await waitFor(() => expect(screen.getByTestId('patrimonio')).toHaveTextContent('239000'))
    // Mientras tanto no se ofrece el euro: no se sabe si la base lo admite.
    expect(screen.getByTestId('disponibles')).toHaveTextContent(/^USD$/)
  })

  it('una tarjeta bimoneda: el lado cuelga de su tarjeta y el disponible y la deuda lo convierten', async () => {
    filasPorTabla.tarjetas_credito = [
      { ...TARJETAS[0], moneda: 'GTQ', tarjeta_principal_id: null },
      // US$10 del ciclo abierto y US$5 por pagar, a Q7.75.
      { ...TARJETAS[0], id: 't1-usd', moneda: 'USD', tarjeta_principal_id: 't1', deuda_actual: 1000, deuda_ciclo_anterior: 500 },
      // Archivada: no se muestra, pero su moneda sí se conoce (sus movimientos siguen).
      { ...TARJETAS[0], id: 't2', nombre: 'Vieja', activa: false, moneda: 'GTQ', tarjeta_principal_id: null },
    ]
    render(<SesionProvider userId="u1" email="k@test.gt"><Sonda /></SesionProvider>)
    await waitFor(() => expect(screen.getByTestId('lado')).toHaveTextContent('t1-usd'))
    expect(screen.getByTestId('tarjetas')).toHaveTextContent('1')
    expect(screen.getByTestId('monedas-tarjetas')).toHaveTextContent('t1:GTQ,t1-usd:USD,t2:GTQ')
    expect(screen.getByTestId('disponible-tc')).toHaveTextContent(String(1000000 - 25000 - 7750))
    expect(screen.getByTestId('deuda')).toHaveTextContent(String(25000 + 7750 + 3875))
    expect(screen.getByTestId('bimoneda')).toHaveTextContent('true')
  })

  it('sin la migración de las bimoneda relee las tarjetas sin la columna y no las ofrece', async () => {
    primerFalloTarjetas = 'column tarjetas_credito.tarjeta_principal_id does not exist'
    render(<SesionProvider userId="u1" email="k@test.gt"><Sonda /></SesionProvider>)
    await waitFor(() => expect(screen.getByTestId('bimoneda')).toHaveTextContent('false'))
    expect(screen.getByTestId('tarjetas')).toHaveTextContent('1')
    expect(screen.getByTestId('err-tarjetas')).toHaveTextContent('-')
    expect(conteo.tarjetas_credito).toBe(2)
  })

  it('el acento guardado en el perfil se aplica al cargar', async () => {
    filasPorTabla.profiles = [{
      nombre: 'Kenneth', moneda: 'GTQ', locale: 'es-GT', zona_horaria: 'America/Guatemala',
      tipo_cambio_usd: 775, tipo_cambio_actualizado_at: null, acento: 'menta',
    }]
    render(<SesionProvider userId="u1" email="k@test.gt"><Sonda /></SesionProvider>)
    await waitFor(() => expect(document.documentElement.dataset.acento).toBe('menta'))
    expect(conteo.profiles).toBe(1)
  })

  it('useSesion() fuera del provider lanza en lugar de devolver datos vacíos', () => {
    // Un contexto nulo silencioso haría que las páginas rendericen Q0.00 como
    // un hecho, que es el mismo defecto que se corrigió en los hooks.
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<Sonda />)).toThrow(/useSesion\(\) requiere/)
    errSpy.mockRestore()
  })
})
