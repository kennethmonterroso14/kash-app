import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import ModalPago from './ModalPago'
import { ConSesion } from '../../test/ConSesion'
import { sesionFalsa } from '../../test/sesionFalsa'
import type { Cuenta } from '../../hooks/useCuentas'
import type { TarjetaCredito } from '../../lib/finanzas'

/**
 * El pago de una tarjeta bimoneda: se elige qué saldo, y desde una cuenta en
 * otra moneda se registra lo que bajó la deuda (en la moneda del saldo) y lo
 * que salió de la cuenta (sugerido con el tipo de cambio, o el que se escriba).
 */

vi.mock('../../lib/supabase', () => ({ supabase: {} }))

const cuenta = (id: string, nombre: string, moneda: Cuenta['moneda']): Cuenta =>
  ({ id, nombre, tipo: 'corriente', saldo: 1_000_000, color: '#fff', activa: true, moneda }) as Cuenta

const lado: TarjetaCredito = {
  id: 'tc1-usd', nombre: 'MCARD', limite_credito: 2_000_000, deuda_actual: 1_500, deuda_ciclo_anterior: 2_000,
  dia_cierre: 16, dia_pago: 5, color: '#fff', activa: true, moneda: 'USD', tarjeta_principal_id: 'tc1',
}
const tc: TarjetaCredito = { ...lado, id: 'tc1', moneda: 'GTQ', tarjeta_principal_id: null, deuda_ciclo_anterior: 50_000, dolares: lado }

function montar(registrarPago = vi.fn().mockResolvedValue(undefined), tarjetasBimoneda = true) {
  render(
    <ConSesion sesion={{
      // Q7.75 por US$1.
      ...sesionFalsa({ tipo_cambio_usd: 775 }),
      cuentas: [cuenta('c-usd', 'BAC Dólares', 'USD'), cuenta('c-q', 'BAC Monetaria', 'GTQ')],
      registrarPago,
      tarjetasBimoneda,
    }}>
      <ModalPago tc={tc} onCerrar={() => {}} />
    </ConSesion>,
  )
  return registrarPago
}

const elegirSaldoEnDolares = () => fireEvent.click(screen.getByRole('radio', { name: 'Saldo en dólares' }))
const cuentaDeCargo = () => screen.getByLabelText('Cuenta de cargo') as HTMLSelectElement

afterEach(cleanup)

describe('ModalPago de una bimoneda', () => {
  it('el saldo en dólares propone lo vencido en dólares y una cuenta en dólares, sin conversión', async () => {
    const registrar = montar()
    elegirSaldoEnDolares()
    expect(screen.getByLabelText('Monto a pagar ($)')).toHaveValue('20.00')
    expect(cuentaDeCargo().value).toBe('c-usd')
    expect(screen.queryByText(/Se debita/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Registrar pago en dólares' }))
    await waitFor(() => expect(registrar).toHaveBeenCalledTimes(1))
    expect(registrar.mock.calls[0][0]).toMatchObject({
      tarjeta_id: 'tc1', moneda: 'USD', monto: 2_000, cuenta_id: 'c-usd', montoCuenta: undefined,
    })
  })

  it('desde quetzales manda lo que bajó la deuda y lo que se debitó, sugerido con el tipo de cambio', async () => {
    const registrar = montar()
    elegirSaldoEnDolares()
    fireEvent.change(cuentaDeCargo(), { target: { value: 'c-q' } })
    // US$20 a Q7.75 = Q155.00, como sugerencia.
    expect(screen.getByLabelText('Se debita (Q)')).toHaveAttribute('placeholder', '155.00')

    fireEvent.click(screen.getByRole('button', { name: 'Registrar pago en dólares' }))
    await waitFor(() => expect(registrar).toHaveBeenCalledTimes(1))
    expect(registrar.mock.calls[0][0]).toMatchObject({ moneda: 'USD', monto: 2_000, cuenta_id: 'c-q', montoCuenta: 15_500 })
  })

  it('si el banco usó otro tipo, se registra lo que se escribió', async () => {
    const registrar = montar()
    elegirSaldoEnDolares()
    fireEvent.change(cuentaDeCargo(), { target: { value: 'c-q' } })
    fireEvent.change(screen.getByLabelText('Se debita (Q)'), { target: { value: '156.00' } })

    fireEvent.click(screen.getByRole('button', { name: 'Registrar pago en dólares' }))
    await waitFor(() => expect(registrar).toHaveBeenCalledTimes(1))
    expect(registrar.mock.calls[0][0]).toMatchObject({ monto: 2_000, montoCuenta: 15_600 })
  })

  it('sin la migración solo ofrece cuentas en la moneda del saldo', () => {
    montar(undefined, false)
    expect([...cuentaDeCargo().options].map(o => o.value)).toEqual(['c-q'])
    elegirSaldoEnDolares()
    expect([...cuentaDeCargo().options].map(o => o.value)).toEqual(['c-usd'])
  })
})
