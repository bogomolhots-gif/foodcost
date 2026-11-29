import { expect, it } from 'vitest';
import { queuedReportsCsv } from './queued-reports.js';

it('выгружает отдельные отчёты с их исходными суммами без контактных полей', () => {
  const csv = queuedReportsCsv([
    {ts:'2026-11-29T10:30:00.000Z',venue:'=Север; зал',days:30,total:270.5,price:1200,fc:22.54,
      tobacco:192,coal:70,bowls:7.5,supplies:1,usedG:250,usedRub:2100,stockG:150,requestId:'r_original',
      phone:'+70000000000',name:'Контакт А',role:'Владелец',tgId:42,tgUser:'private_user'},
    {ts:'2026-11-28T09:00:00.000Z',venue:'Восточная',total:280,price:1500},
  ]);
  expect(csv.startsWith('\uFEFFДата отчёта')).toBe(true);
  expect(csv).toContain('2026-11-29T10:30:00.000Z;"\'=Север; зал";30;270,5;1200;22,54;192;70;7,5;1;250;2100;150;r_original');
  expect(csv).toContain('2026-11-28T09:00:00.000Z;Восточная;;280;1500');
  expect(csv).not.toMatch(/\+70000000000|Контакт А|Владелец|private_user/u);
});
