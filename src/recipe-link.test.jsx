// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import App from "./App.jsx";
import { DEFAULTS } from "./calc.js";
import { readRecipeLink } from "./recipe-link.js";
import { readMixRecipe } from "./recipe-paste.js";

const encode=rows=>"cost1_"+Buffer.from(JSON.stringify(rows)).toString("base64url");
const rows=[["Груша","Юг","",125],["Мята","Север","Core",115]];
const key="foodcost:station:v3";
afterEach(()=>{
  cleanup(); localStorage.clear(); window.history.replaceState(null,"","/");
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("показывает в Food Cost состав на сверку без автоматического изменения остатков",async()=>{
  const arrivals=[{id:"a1",name:"Груша",brand:"Юг",grams:"200",price:"4000"},
    {id:"a2",name:"Мята",brand:"Север",grams:"300",price:"3000"}];
  const station={...DEFAULTS,profile:{consent:true,venue:"Зал",name:"Мастер",phone:"+79000000000"},arrivals};
  localStorage.setItem(key,JSON.stringify(station));
  vi.spyOn(window,"scrollTo").mockImplementation(()=>{});
  vi.stubGlobal("fetch",vi.fn());
  window.history.replaceState(null,"","/?tgWebAppStartParam="+encode(rows));
  render(<App/>);
  const commit=await screen.findByRole("button",{name:"Перенести состав"});
  expect(commit).toBeEnabled();
  expect(screen.getByText("Мята · Север · Core")).toBeVisible();
  expect(JSON.parse(localStorage.getItem(key)).mixQuote).toEqual(station.mixQuote);
  fireEvent.click(commit);
  expect(JSON.parse(localStorage.getItem(key)).mixQuote.map(l=>l.grams)).toEqual(["12.5","11.5"]);
  expect(JSON.parse(localStorage.getItem(key)).arrivals).toEqual(arrivals);
  expect(fetch).not.toHaveBeenCalled();
});

it("отбрасывает конфликтующие ссылки, подмену названия и неверный вес",()=>{
  const read=start_param=>readRecipeLink({hash:"",search:""},{initDataUnsafe:{start_param}});
  expect(read(encode(rows))).toContain("12.5 г");
  for (const code of ["cost1_invalid",encode([]),encode([["а\nб","","",50]]),encode([["X","","",-1]]),
     encode([["X","","",1.3]]),encode([["X","","",10001]]),encode([["X","","",1,true]])]) expect(read(code)).toBe("");
  expect(readRecipeLink({hash:"#tgWebAppStartParam="+encode(rows), search:"?startapp=pilot"})).toBe("");
});

it("принимает текст с укладкой и процентами, проверяя итог в граммах",()=>{
  const text="Общий вес 24,0 г\nСектора · раздели чашу по долям ароматов.\nГруша · Юг — 12,0 г (50%)\nМята · Север · Core — 12,0 г (50%)";
  const shelf=rows.map(([name,brand],key)=>({name,brand,key}));
  expect(readMixRecipe(text,shelf)).toMatchObject({total:24,missing:[]});
  expect(readMixRecipe(text.replace("24,0","26,0"),shelf).error).toMatch(/вес/);
});
