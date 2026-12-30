// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { computeCost, computeShelf, DEFAULTS } from './calc.js';
import StationDigest from './StationDigest.jsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const click = text => fireEvent.click(screen.getByText(text));
const summary = () => decodeURIComponent(screen.getByText('Скачать сводку TXT').getAttribute('href').split(',')[1]);

async function open(share, writeText) {
  vi.stubGlobal('navigator', { share, clipboard: { writeText } });
  const station = { ...DEFAULTS, days: '10', factHookahs: '3', profile: { name: 'Алла', venue: 'Зал' },
    inv: { Apple: { start: 130, end: 10 }, Orange: { start: 40, end: 0 }, Ice: { start: 30, end: '' } } };
  const shelf = computeShelf(station);
  render(<StationDigest station={station} shelf={shelf} cost={computeCost(station, shelf)} menu={[]} />);
  expect(screen.queryByText('Скачать сводку TXT')).toBeNull();
  click('Сводка для Telegram');
  await screen.findByText('Сотрудник');
}

describe('состав и ручная передача сводки', () => {
  it('только по нажатию передаёт ровно показанный текст для смены или владельца', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const copy = vi.fn().mockResolvedValue(undefined);
    await open(share, copy);
    const owner = summary();
    expect(owner).toContain('Себестоимость чаши');
    click('Сотрудник');
    const shift = summary();
    expect(shift).toContain('Закончились · 1 поз.');
    expect(shift).toContain('до суток · 1 поз.');
    expect(shift).toContain('Проверить остатки · 1 поз.');
    expect(shift).not.toMatch(/₽|%|себестоимость|кассе|Алла|Зал|Apple|Orange|Ice/iu);
    expect(share).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
    click('Поделиться');
    await waitFor(() => expect(screen.getByText('Поделиться').disabled).toBe(false));
    expect(share.mock.calls).toEqual([[{ text: shift }]]);
    click('Владелец');
    click('Скопировать сводку');
    await screen.findByText(/Сводка скопирована/u);
    expect(copy.mock.calls).toEqual([[owner]]);
    expect(share).toHaveBeenCalledOnce();
  });

  it('не копирует и не повторяет попытку после отмены системного диалога', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('Cancel', 'AbortError'));
    const copy = vi.fn();
    await open(share, copy);
    click('Поделиться');
    await waitFor(() => expect(screen.getByText('Поделиться').disabled).toBe(false));
    expect(share).toHaveBeenCalledOnce();
    expect(copy).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('оставляет ручное копирование и TXT при ограничениях браузера', async () => {
    await open(undefined, vi.fn().mockRejectedValue(new Error('Denied')));
    expect(screen.queryByText('Поделиться')).toBeNull();
    click('Скопировать сводку');
    await screen.findByText(/Скопируйте текст выше вручную/u);
    expect(window.getSelection().toString()).toBe(summary());
  });
});
