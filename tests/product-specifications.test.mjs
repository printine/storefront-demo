import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const file=resolve("components/ProductSpecificationPicker.tsx");
const require = createRequire(file);
const labelsFile=resolve("lib/product-option-label.ts"), labels=new Module(labelsFile); labels.require=createRequire(labelsFile);
labels._compile(ts.transpileModule(readFileSync(labelsFile,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,labelsFile);
const mod=new Module(file); mod.require=id=>id==="@/lib/product-option-label" ? labels.exports : require(id);
mod._compile(ts.transpileModule(readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,file);
const {ProductSpecificationPicker,matchingSpecificationVariant}=mod.exports;
const options=[{name:"Size",values:[{value:"S"},{value:"L"},{value:"Unavailable"}]},{name:"Color",values:[{value:"Red",colorHex:"#ff0000"},{value:"Blue"}]}];
const variants=[{id:"sr",title:"Small Red",optionValues:{Size:"S",Color:"Red"}},{id:"lr",title:"Large Red",optionValues:{Size:"L",Color:"Red"}},
  {id:"lb",title:"Large Blue",optionValues:{Size:"L",Color:"Blue"}}];

test("shared specification selection preserves other options and falls back only to an existing combination",()=>{
  assert.equal(matchingSpecificationVariant(variants,options,variants[0],"Size","L").id,"lr");
  assert.equal(matchingSpecificationVariant(variants,options,variants[0],"Color","Blue").id,"lb");
  assert.equal(matchingSpecificationVariant(variants,options,variants[0],"Size","Unavailable"),undefined);
});
test("both customization modes share button groups, selected state and color swatches",()=>{
  const html=renderToStaticMarkup(createElement(ProductSpecificationPicker,{options,variants,selected:variants[0],onSelect(){}}));
  assert.match(html,/role="group" aria-label="Size"/); assert.match(html,/role="group" aria-label="Color"/);
  assert.match(html,/aria-pressed="true">S<\/button>/); assert.match(html,/aria-pressed="false">L<\/button>/);
  assert.ok(html.includes('background-color:#ff0000')); assert.ok(!html.includes("Unavailable"));
  assert.ok(!html.includes("Reference"));
});
test("selection callbacks return the real variant ID, and upload/cart busy states disable all choices",()=>{
  let selected;
  const tree=ProductSpecificationPicker({options,variants,selected:variants[0],onSelect:id=>selected=id});
  const groups=tree.props.children;
  groups[0].props.children[1].props.children[1].props.onClick(); assert.equal(selected,"lr");
  groups[1].props.children[1].props.children[1].props.onClick(); assert.equal(selected,"lb");
  const html=renderToStaticMarkup(createElement(ProductSpecificationPicker,{options,variants,selected:variants[0],onSelect(){},disabled:true}));
  assert.equal((html.match(/disabled=""/g)||[]).length,4);
});
test("a single or unnamed specification is still displayed as a selectable button",()=>{
  let selected; const choice={id:"one",title:"ONESIZE",optionValues:{}};
  const tree=ProductSpecificationPicker({options:[],variants:[choice],selected:choice,onSelect:id=>selected=id});
  tree.props.children.props.children[1].props.children[0].props.onClick(); assert.equal(selected,"one");
  const html=renderToStaticMarkup(createElement(ProductSpecificationPicker,{options:[],variants:[choice],selected:choice,onSelect(){}}));
  assert.match(html,/aria-pressed="true">ONESIZE<\/button>/);
});

test("Chinese size labels display as Size while source keys, values and SKU selection stay unchanged",()=>{
  const sourceOptions=options.map(option=>({...option,name:option.name==="Size"?"尺寸":option.name}));
  const sourceVariants=variants.map(variant=>({...variant,optionValues:{尺寸:variant.optionValues.Size,Color:variant.optionValues.Color}}));
  const before=JSON.stringify({sourceOptions,sourceVariants});
  let selected;
  const props={options:sourceOptions,variants:sourceVariants,selected:sourceVariants[0],onSelect:id=>selected=id};
  const html=renderToStaticMarkup(createElement(ProductSpecificationPicker,props));
  assert.match(html,/aria-label="Size"/); assert.match(html,/<strong>Size<\/strong>/); assert.ok(!html.includes("尺寸"));
  const tree=ProductSpecificationPicker(props);
  tree.props.children[0].props.children[1].props.children[1].props.onClick(); assert.equal(selected,"lr");
  assert.equal(JSON.stringify({sourceOptions,sourceVariants}),before);
  for(const name of ["尺寸"," 尺寸 ","size","SIZE","Size"]) assert.equal(labels.exports.productOptionLabel(name),"Size");
  assert.equal(labels.exports.productOptionLabel("Color"),"Color");
});
