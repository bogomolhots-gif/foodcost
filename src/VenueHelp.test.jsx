// @vitest-environment jsdom
import { expect,it } from "vitest";
import { render,fireEvent,screen } from "@testing-library/react";
import VenueHelp from "./VenueHelp.jsx";

it("оставляет услуги необязательными и открывает только подготовленный черновик",()=>{
  const {unmount}=render(<VenueHelp station={{phone:"private",venue:"private"}}/>);
  fireEvent.click(screen.getByText("Помощь с настройкой заведения"));
  expect(screen.getByText(/Все расчёты в приложении бесплатны/)).toBeTruthy();
  const select=screen.getByLabelText("Задача для специалиста");
  expect(select.children.length).toBe(5);
  fireEvent.change(select,{target:{value:"2"}});
  const address=decodeURIComponent(screen.getByText("Подготовить письмо").href);
  expect(address).toMatch(/^mailto:bogomolhots@gmail\.com\?/);
  expect(address).toContain("1С или iiko");
  expect(address).not.toContain("private");
  unmount();
});
