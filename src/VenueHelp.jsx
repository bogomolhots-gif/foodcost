import React, { useState } from "react";

const services = [
  ["Первая инвентаризация","Разберём одну точку, начальные остатки, единицы измерения и сверку суммы."],
  ["Сравнение двух периодов","Сверим расход и план по двум закрытым периодам и найдём позиции для проверки."],
  ["Обмен данными с 1С или iiko","Проверим, как сопоставить строки вашей выгрузки с меню заведения."],
  ["Карта меню","Подготовим карточки рецептов и расчёт себестоимости для вашей команды."],
  ["Индивидуальная настройка","Уточним, какие расчёты и отчёты нужны вашей сети."],
];

// The invitation never includes the station, account, stock, phone or prices.
export default function VenueHelp() {
  const [picked,setPicked]=useState(0);
  const [title,detail]=services[picked];
  const subject="Food Cost · "+title;
  const draft="Здравствуйте! Интересует услуга «"+title+"». Подскажите, что подготовить, сроки и стоимость.";
  return <details className="group venue-help">
    <summary className="row tap">Помощь с настройкой заведения</summary>
    <div className="row block">
      <p>Все расчёты в приложении бесплатны. Отдельно можно обсудить платную работу специалиста.</p>
      <label>Выберите задачу
        <select aria-label="Задача для специалиста" value={picked} onChange={e=>setPicked(Number(e.target.value))}
          style={{display:"block",width:"100%",maxWidth:"100%",paddingBlock:12,color:"inherit",background:"transparent",fontSize:16}}>
          {services.map(([name],i)=><option key={name} value={i}>{name}</option>)}
        </select>
      </label>
      <p>{detail}</p>
      <p>Откроется черновик письма без данных заведения. Вы сами решаете, отправлять ли его.</p>
    </div>
    <a className="row tap" href={"mailto:bogomolhots@gmail.com?subject="+encodeURIComponent(subject)+"&body="+encodeURIComponent(draft)}>Подготовить письмо</a>
  </details>;
}
