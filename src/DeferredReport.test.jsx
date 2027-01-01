// @vitest-environment jsdom
import React, { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { deferReport, PrepareReports } from './DeferredReport.jsx';

const report = { default: ({ venue }) => <input aria-label="Замер" defaultValue={venue} />, css: 'input{color:inherit}' };
const input = () => screen.getByRole('textbox');
const retry = () => fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }));
function connection(online) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
  fireEvent(window, new Event(online ? 'online' : 'offline'));
}
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

it('не загружает код при регистрации, объединяет одновременные открытия и сохраняет ввод при смене сети', async () => {
  const load = vi.fn().mockResolvedValue(report);
  const View = deferReport(load);
  expect(load).not.toHaveBeenCalled();
  render(<StrictMode><View venue="Север" /></StrictMode>);
  expect(screen.getByRole('status')).toBeVisible();
  await screen.findByRole('textbox');
  fireEvent.change(input(), { target: { value: 'черновик' } });
  connection(false);
  connection(true);
  expect(input()).toHaveValue('черновик');
  expect(load).toHaveBeenCalledTimes(1);
  expect(document.querySelector('style').textContent).toBe(report.css);
});

it('без связи ждёт возврата сети и повторно открывается без неё, данные другой точки не переносит', async () => {
  const load = vi.fn().mockResolvedValue(report);
  const View = deferReport(load);
  connection(false);
  const first = render(<View venue="Север" />);
  await screen.findByRole('alert');
  expect(load).not.toHaveBeenCalled();
  connection(true);
  expect(await screen.findByRole('textbox')).toHaveValue('Север');
  first.unmount();
  connection(false);
  render(<View venue="Юг" />);
  expect(input()).toHaveValue('Юг');
  expect(load).toHaveBeenCalledTimes(1);
});

it('при ошибке файла и повреждённом модуле предлагает повтор, оставляет станцию и форму нетронутыми', async () => {
  const load = vi.fn().mockRejectedValueOnce(new Error('404')).mockResolvedValueOnce({}).mockResolvedValue(report);
  const View = deferReport(load);
  localStorage.setItem('foodcost:station:v3', 'сохранённая версия');
  render(<><textarea aria-label="Накладная" defaultValue="мой черновик" /><View /></>);
  await screen.findByRole('alert');
  retry();
  await screen.findByRole('alert');
  retry();
  await screen.findByLabelText('Замер');
  expect(load.mock.calls).toEqual([[0], [1], [2]]);
  expect(screen.getByLabelText('Накладная')).toHaveValue('мой черновик');
  expect(localStorage.getItem('foodcost:station:v3')).toBe('сохранённая версия');
});

it('после закрытия не перезапускает загрузку при восстановлении связи', async () => {
  const load = vi.fn().mockRejectedValue(new Error('blocked'));
  const View = deferReport(load);
  const first = render(<View />);
  await screen.findByRole('alert');
  first.unmount();
  connection(true);
  await act(async () => {});
  expect(load).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('освобождает зависший запрос и не подменяет успешный повтор опоздавшим ответом', async () => {
  vi.useFakeTimers();
  let resolveFirst;
  const first = new Promise(resolve => { resolveFirst = resolve; });
  const View = deferReport(vi.fn().mockReturnValueOnce(first).mockResolvedValue(report));
  render(<View venue="Юг"/>);
  await act(async () => vi.advanceTimersByTimeAsync(12001));
  expect(screen.getByRole('alert')).toBeVisible();
  await act(async () => retry());
  await act(async () => resolveFirst({ default: () => <b>Поздно</b> }));
  expect(input()).toHaveValue('Юг');
  expect(await View.prepare()).toBe(report);
});

it('по явному нажатию готовит все три экрана до закрытия страницы и объясняет неполную подготовку', async () => {
  const button = () => screen.getByRole('button', { name: 'Подготовить отчёты без сети' });
  connection(false);
  render(<PrepareReports />);
  fireEvent.click(button());
  expect(await screen.findByRole('alert')).toHaveTextContent('0 из 3');
  connection(true);
  fireEvent.click(button());
  expect(await screen.findByRole('status')).toHaveTextContent('Все три отчёта готовы');
  cleanup();
  connection(false);
  render(<PrepareReports />);
  expect(screen.getByRole('status')).toHaveTextContent('Все три отчёта готовы');
});
