import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { sesionFalsa } from '../test/sesionFalsa'
import { ConSesion } from '../test/ConSesion'
import { useMonedas } from './useMonedas'
import type { Perfil, Sesion } from '../context/sesion'

/**
 * Qué monedas se le pueden poner a una cuenta y cómo se nombran: el euro solo
 * con su tipo de cambio (o sea, con su migración), y nunca la moneda del perfil
 * repetida como "extranjera".
 */

function Sonda() {
  const { monedasCuenta, nombre, sufijo, unidad } = useMonedas()
  return (
    <div>
      <p data-testid="ofrecidas">{monedasCuenta.join(',')}</p>
      <p data-testid="nombres">{[nombre('GTQ'), nombre('USD'), nombre('EUR')].join(',')}</p>
      <p data-testid="sufijos">{`[${sufijo('GTQ')}][${sufijo('USD')}][${sufijo('EUR')}]`}</p>
      <p data-testid="unidades">{[unidad('USD'), unidad('EUR')].join(',')}</p>
    </div>
  )
}

const montar = (perfil: Partial<Perfil>, monedasDisponibles: Sesion['monedasDisponibles'] = ['USD', 'EUR']) =>
  render(<ConSesion sesion={{ ...sesionFalsa(perfil), monedasDisponibles }}><Sonda /></ConSesion>)

afterEach(() => cleanup())

describe('useMonedas', () => {
  it('con la base al día ofrece quetzales, dólares y euros', () => {
    montar({})
    expect(screen.getByTestId('ofrecidas')).toHaveTextContent('GTQ,USD,EUR')
    expect(screen.getByTestId('nombres')).toHaveTextContent('quetzales,dólares,euros')
    expect(screen.getByTestId('sufijos')).toHaveTextContent('[][ (US$)][ (€)]')
    expect(screen.getByTestId('unidades')).toHaveTextContent('US$1,€1')
  })

  it('sin la migración del euro no lo ofrece', () => {
    montar({}, ['USD'])
    expect(screen.getByTestId('ofrecidas')).toHaveTextContent(/^GTQ,USD$/)
  })

  it('con el perfil en dólares no repite el dólar como moneda extranjera', () => {
    montar({ moneda: 'USD', locale: 'en-US', tipo_cambio_eur: 116 })
    expect(screen.getByTestId('ofrecidas')).toHaveTextContent(/^GTQ,EUR$/)
    expect(screen.getByTestId('nombres')).toHaveTextContent(/^dólares,dólares,euros$/)
  })

  it('con el perfil en lempiras, la moneda local se nombra por su código', () => {
    montar({ moneda: 'HNL', locale: 'es-HN', tipo_cambio_eur: 2900 })
    expect(screen.getByTestId('nombres')).toHaveTextContent(/^HNL,dólares,euros$/)
  })
})
