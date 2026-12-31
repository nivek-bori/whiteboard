"use strict";
module.exports = validate20;
module.exports.default = validate20;
const schema31 = {"$schema":"https://json-schema.org/draft/2020-12/schema","title":"Whiteboard v2","type":"object","required":["schemaVersion","boxes","arrows"],"additionalProperties":false,"properties":{"schemaVersion":{"type":"integer","const":2},"boxes":{"type":"object","propertyNames":{"$ref":"#/$defs/id"},"additionalProperties":{"$ref":"#/$defs/box"}},"arrows":{"type":"object","propertyNames":{"$ref":"#/$defs/id"},"additionalProperties":{"$ref":"#/$defs/arrow"}},"trees":{"type":"object","propertyNames":{"$ref":"#/$defs/id"},"additionalProperties":{"$ref":"#/$defs/tree"}},"detached":{"type":"object","propertyNames":{"$ref":"#/$defs/id"},"additionalProperties":{"$ref":"#/$defs/box"}}},"$defs":{"id":{"type":"string","pattern":"^[A-Za-z][A-Za-z0-9_-]{0,63}$"},"coordinate":{"type":"number","minimum":-1000000,"maximum":1000000},"color":{"type":"string","enum":["black","grey","light-violet","violet","blue","light-blue","yellow","orange","green","light-green","light-red","red"]},"font":{"type":"string","enum":["draw","sans","serif","mono","times"]},"box":{"type":"object","required":["x","y","text"],"additionalProperties":false,"properties":{"x":{"$ref":"#/$defs/coordinate"},"y":{"$ref":"#/$defs/coordinate"},"text":{"type":"string","maxLength":32768,"pattern":"\\S"},"aiProtected":{"type":"boolean"},"width":{"type":"number","minimum":16,"maximum":16384},"z":{"type":"integer","minimum":0,"maximum":9007199254740991},"color":{"$ref":"#/$defs/color"},"font":{"$ref":"#/$defs/font"},"subboard":{"$ref":"#"},"image":{"type":"object","required":["id","w","h"],"additionalProperties":false,"properties":{"id":{"type":"string","pattern":"^[0-9a-f]{64}$"},"w":{"type":"integer","minimum":1,"maximum":65535},"h":{"type":"integer","minimum":1,"maximum":65535}}},"formats":{"type":"array","maxItems":65536,"items":{"type":"object","required":["start","end"],"minProperties":3,"additionalProperties":false,"properties":{"start":{"type":"integer","minimum":0},"end":{"type":"integer","minimum":1},"bold":{"const":true},"italic":{"const":true},"underline":{"const":true}}}}}},"arrow":{"type":"object","required":["from","to"],"additionalProperties":false,"properties":{"from":{"$ref":"#/$defs/id"},"to":{"$ref":"#/$defs/id"},"aiProtected":{"type":"boolean"},"color":{"$ref":"#/$defs/color"}}},"tree":{"type":"object","required":["members","x","y","layout"],"additionalProperties":false,"properties":{"members":{"type":"array","minItems":2,"uniqueItems":true,"items":{"type":"string","$ref":"#/$defs/id"}},"x":{"$ref":"#/$defs/coordinate"},"y":{"$ref":"#/$defs/coordinate"},"layout":{"type":"string","enum":["tree","graph","none"]},"offsets":{"type":"object","propertyNames":{"$ref":"#/$defs/id"},"additionalProperties":{"type":"object","required":["x","y"],"additionalProperties":false,"properties":{"x":{"$ref":"#/$defs/coordinate"},"y":{"$ref":"#/$defs/coordinate"}}}},"order":{"type":"object","required":["roots","children"],"additionalProperties":false,"properties":{"roots":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/id"}},"children":{"type":"object","propertyNames":{"$ref":"#/$defs/id"},"additionalProperties":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/id"}}}}}},"if":{"properties":{"layout":{"const":"tree"}}},"then":{"required":["order"],"properties":{"order":true}},"else":{"properties":{"order":false}}}}};
const schema32 = {"type":"string","pattern":"^[A-Za-z][A-Za-z0-9_-]{0,63}$"};
const func0 = Object.prototype.hasOwnProperty;
const pattern4 = new RegExp("^[A-Za-z][A-Za-z0-9_-]{0,63}$", "u");
const schema33 = {"type":"object","required":["x","y","text"],"additionalProperties":false,"properties":{"x":{"$ref":"#/$defs/coordinate"},"y":{"$ref":"#/$defs/coordinate"},"text":{"type":"string","maxLength":32768,"pattern":"\\S"},"aiProtected":{"type":"boolean"},"width":{"type":"number","minimum":16,"maximum":16384},"z":{"type":"integer","minimum":0,"maximum":9007199254740991},"color":{"$ref":"#/$defs/color"},"font":{"$ref":"#/$defs/font"},"subboard":{"$ref":"#"},"image":{"type":"object","required":["id","w","h"],"additionalProperties":false,"properties":{"id":{"type":"string","pattern":"^[0-9a-f]{64}$"},"w":{"type":"integer","minimum":1,"maximum":65535},"h":{"type":"integer","minimum":1,"maximum":65535}}},"formats":{"type":"array","maxItems":65536,"items":{"type":"object","required":["start","end"],"minProperties":3,"additionalProperties":false,"properties":{"start":{"type":"integer","minimum":0},"end":{"type":"integer","minimum":1},"bold":{"const":true},"italic":{"const":true},"underline":{"const":true}}}}}};
const schema34 = {"type":"number","minimum":-1000000,"maximum":1000000};
const schema36 = {"type":"string","enum":["black","grey","light-violet","violet","blue","light-blue","yellow","orange","green","light-green","light-red","red"]};
const schema37 = {"type":"string","enum":["draw","sans","serif","mono","times"]};
const func72 = require("ajv/dist/runtime/ucs2length").default;
const pattern5 = new RegExp("\\S", "u");
const pattern6 = new RegExp("^[0-9a-f]{64}$", "u");
const wrapper0 = {validate: validate20};

function validate21(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate21.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(errors === 0){
if(data && typeof data == "object" && !Array.isArray(data)){
let missing0;
if(((((data.x === undefined) || (!(func0.call(data, "x")))) && (missing0 = "x")) || (((data.y === undefined) || (!(func0.call(data, "y")))) && (missing0 = "y"))) || (((data.text === undefined) || (!(func0.call(data, "text")))) && (missing0 = "text"))){
validate21.errors = [{instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: missing0},message:"must have required property '"+missing0+"'"}];
return false;
}
else {
const _errs1 = errors;
for(const key0 of Object.keys(data)){
if(!(func0.call(schema33.properties, key0))){
validate21.errors = [{instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"}];
return false;
break;
}
}
if(_errs1 === errors){
if(data.x !== undefined && func0.call(data, "x")){
let data0 = data.x;
const _errs2 = errors;
const _errs3 = errors;
if(errors === _errs3){
if((typeof data0 == "number") && (isFinite(data0))){
if(data0 > 1000000 || isNaN(data0)){
validate21.errors = [{instancePath:instancePath+"/x",schemaPath:"#/$defs/coordinate/maximum",keyword:"maximum",params:{comparison: "<=", limit: 1000000},message:"must be <= 1000000"}];
return false;
}
else {
if(data0 < -1000000 || isNaN(data0)){
validate21.errors = [{instancePath:instancePath+"/x",schemaPath:"#/$defs/coordinate/minimum",keyword:"minimum",params:{comparison: ">=", limit: -1000000},message:"must be >= -1000000"}];
return false;
}
}
}
else {
validate21.errors = [{instancePath:instancePath+"/x",schemaPath:"#/$defs/coordinate/type",keyword:"type",params:{type: "number"},message:"must be number"}];
return false;
}
}
var valid0 = _errs2 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.y !== undefined && func0.call(data, "y")){
let data1 = data.y;
const _errs5 = errors;
const _errs6 = errors;
if(errors === _errs6){
if((typeof data1 == "number") && (isFinite(data1))){
if(data1 > 1000000 || isNaN(data1)){
validate21.errors = [{instancePath:instancePath+"/y",schemaPath:"#/$defs/coordinate/maximum",keyword:"maximum",params:{comparison: "<=", limit: 1000000},message:"must be <= 1000000"}];
return false;
}
else {
if(data1 < -1000000 || isNaN(data1)){
validate21.errors = [{instancePath:instancePath+"/y",schemaPath:"#/$defs/coordinate/minimum",keyword:"minimum",params:{comparison: ">=", limit: -1000000},message:"must be >= -1000000"}];
return false;
}
}
}
else {
validate21.errors = [{instancePath:instancePath+"/y",schemaPath:"#/$defs/coordinate/type",keyword:"type",params:{type: "number"},message:"must be number"}];
return false;
}
}
var valid0 = _errs5 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.text !== undefined && func0.call(data, "text")){
let data2 = data.text;
const _errs8 = errors;
if(errors === _errs8){
if(typeof data2 === "string"){
if(func72(data2) > 32768){
validate21.errors = [{instancePath:instancePath+"/text",schemaPath:"#/properties/text/maxLength",keyword:"maxLength",params:{limit: 32768},message:"must NOT have more than 32768 characters"}];
return false;
}
else {
if(!pattern5.test(data2)){
validate21.errors = [{instancePath:instancePath+"/text",schemaPath:"#/properties/text/pattern",keyword:"pattern",params:{pattern: "\\S"},message:"must match pattern \""+"\\S"+"\""}];
return false;
}
}
}
else {
validate21.errors = [{instancePath:instancePath+"/text",schemaPath:"#/properties/text/type",keyword:"type",params:{type: "string"},message:"must be string"}];
return false;
}
}
var valid0 = _errs8 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.aiProtected !== undefined && func0.call(data, "aiProtected")){
const _errs10 = errors;
if(typeof data.aiProtected !== "boolean"){
validate21.errors = [{instancePath:instancePath+"/aiProtected",schemaPath:"#/properties/aiProtected/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"}];
return false;
}
var valid0 = _errs10 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.width !== undefined && func0.call(data, "width")){
let data4 = data.width;
const _errs12 = errors;
if(errors === _errs12){
if((typeof data4 == "number") && (isFinite(data4))){
if(data4 > 16384 || isNaN(data4)){
validate21.errors = [{instancePath:instancePath+"/width",schemaPath:"#/properties/width/maximum",keyword:"maximum",params:{comparison: "<=", limit: 16384},message:"must be <= 16384"}];
return false;
}
else {
if(data4 < 16 || isNaN(data4)){
validate21.errors = [{instancePath:instancePath+"/width",schemaPath:"#/properties/width/minimum",keyword:"minimum",params:{comparison: ">=", limit: 16},message:"must be >= 16"}];
return false;
}
}
}
else {
validate21.errors = [{instancePath:instancePath+"/width",schemaPath:"#/properties/width/type",keyword:"type",params:{type: "number"},message:"must be number"}];
return false;
}
}
var valid0 = _errs12 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.z !== undefined && func0.call(data, "z")){
let data5 = data.z;
const _errs14 = errors;
if(!(((typeof data5 == "number") && (!(data5 % 1) && !isNaN(data5))) && (isFinite(data5)))){
validate21.errors = [{instancePath:instancePath+"/z",schemaPath:"#/properties/z/type",keyword:"type",params:{type: "integer"},message:"must be integer"}];
return false;
}
if(errors === _errs14){
if((typeof data5 == "number") && (isFinite(data5))){
if(data5 > 9007199254740991 || isNaN(data5)){
validate21.errors = [{instancePath:instancePath+"/z",schemaPath:"#/properties/z/maximum",keyword:"maximum",params:{comparison: "<=", limit: 9007199254740991},message:"must be <= 9007199254740991"}];
return false;
}
else {
if(data5 < 0 || isNaN(data5)){
validate21.errors = [{instancePath:instancePath+"/z",schemaPath:"#/properties/z/minimum",keyword:"minimum",params:{comparison: ">=", limit: 0},message:"must be >= 0"}];
return false;
}
}
}
}
var valid0 = _errs14 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.color !== undefined && func0.call(data, "color")){
let data6 = data.color;
const _errs16 = errors;
if(typeof data6 !== "string"){
validate21.errors = [{instancePath:instancePath+"/color",schemaPath:"#/$defs/color/type",keyword:"type",params:{type: "string"},message:"must be string"}];
return false;
}
if(!((((((((((((data6 === "black") || (data6 === "grey")) || (data6 === "light-violet")) || (data6 === "violet")) || (data6 === "blue")) || (data6 === "light-blue")) || (data6 === "yellow")) || (data6 === "orange")) || (data6 === "green")) || (data6 === "light-green")) || (data6 === "light-red")) || (data6 === "red"))){
validate21.errors = [{instancePath:instancePath+"/color",schemaPath:"#/$defs/color/enum",keyword:"enum",params:{allowedValues: schema36.enum},message:"must be equal to one of the allowed values"}];
return false;
}
var valid0 = _errs16 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.font !== undefined && func0.call(data, "font")){
let data7 = data.font;
const _errs19 = errors;
if(typeof data7 !== "string"){
validate21.errors = [{instancePath:instancePath+"/font",schemaPath:"#/$defs/font/type",keyword:"type",params:{type: "string"},message:"must be string"}];
return false;
}
if(!(((((data7 === "draw") || (data7 === "sans")) || (data7 === "serif")) || (data7 === "mono")) || (data7 === "times"))){
validate21.errors = [{instancePath:instancePath+"/font",schemaPath:"#/$defs/font/enum",keyword:"enum",params:{allowedValues: schema37.enum},message:"must be equal to one of the allowed values"}];
return false;
}
var valid0 = _errs19 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.subboard !== undefined && func0.call(data, "subboard")){
const _errs22 = errors;
if(!(wrapper0.validate(data.subboard, {instancePath:instancePath+"/subboard",parentData:data,parentDataProperty:"subboard",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? wrapper0.validate.errors : vErrors.concat(wrapper0.validate.errors);
errors = vErrors.length;
}
var valid0 = _errs22 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.image !== undefined && func0.call(data, "image")){
let data9 = data.image;
const _errs23 = errors;
if(errors === _errs23){
if(data9 && typeof data9 == "object" && !Array.isArray(data9)){
let missing1;
if(((((data9.id === undefined) || (!(func0.call(data9, "id")))) && (missing1 = "id")) || (((data9.w === undefined) || (!(func0.call(data9, "w")))) && (missing1 = "w"))) || (((data9.h === undefined) || (!(func0.call(data9, "h")))) && (missing1 = "h"))){
validate21.errors = [{instancePath:instancePath+"/image",schemaPath:"#/properties/image/required",keyword:"required",params:{missingProperty: missing1},message:"must have required property '"+missing1+"'"}];
return false;
}
else {
const _errs25 = errors;
for(const key1 of Object.keys(data9)){
if(!(((key1 === "id") || (key1 === "w")) || (key1 === "h"))){
validate21.errors = [{instancePath:instancePath+"/image",schemaPath:"#/properties/image/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key1},message:"must NOT have additional properties"}];
return false;
break;
}
}
if(_errs25 === errors){
if(data9.id !== undefined && func0.call(data9, "id")){
let data10 = data9.id;
const _errs26 = errors;
if(errors === _errs26){
if(typeof data10 === "string"){
if(!pattern6.test(data10)){
validate21.errors = [{instancePath:instancePath+"/image/id",schemaPath:"#/properties/image/properties/id/pattern",keyword:"pattern",params:{pattern: "^[0-9a-f]{64}$"},message:"must match pattern \""+"^[0-9a-f]{64}$"+"\""}];
return false;
}
}
else {
validate21.errors = [{instancePath:instancePath+"/image/id",schemaPath:"#/properties/image/properties/id/type",keyword:"type",params:{type: "string"},message:"must be string"}];
return false;
}
}
var valid5 = _errs26 === errors;
}
else {
var valid5 = true;
}
if(valid5){
if(data9.w !== undefined && func0.call(data9, "w")){
let data11 = data9.w;
const _errs28 = errors;
if(!(((typeof data11 == "number") && (!(data11 % 1) && !isNaN(data11))) && (isFinite(data11)))){
validate21.errors = [{instancePath:instancePath+"/image/w",schemaPath:"#/properties/image/properties/w/type",keyword:"type",params:{type: "integer"},message:"must be integer"}];
return false;
}
if(errors === _errs28){
if((typeof data11 == "number") && (isFinite(data11))){
if(data11 > 65535 || isNaN(data11)){
validate21.errors = [{instancePath:instancePath+"/image/w",schemaPath:"#/properties/image/properties/w/maximum",keyword:"maximum",params:{comparison: "<=", limit: 65535},message:"must be <= 65535"}];
return false;
}
else {
if(data11 < 1 || isNaN(data11)){
validate21.errors = [{instancePath:instancePath+"/image/w",schemaPath:"#/properties/image/properties/w/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"}];
return false;
}
}
}
}
var valid5 = _errs28 === errors;
}
else {
var valid5 = true;
}
if(valid5){
if(data9.h !== undefined && func0.call(data9, "h")){
let data12 = data9.h;
const _errs30 = errors;
if(!(((typeof data12 == "number") && (!(data12 % 1) && !isNaN(data12))) && (isFinite(data12)))){
validate21.errors = [{instancePath:instancePath+"/image/h",schemaPath:"#/properties/image/properties/h/type",keyword:"type",params:{type: "integer"},message:"must be integer"}];
return false;
}
if(errors === _errs30){
if((typeof data12 == "number") && (isFinite(data12))){
if(data12 > 65535 || isNaN(data12)){
validate21.errors = [{instancePath:instancePath+"/image/h",schemaPath:"#/properties/image/properties/h/maximum",keyword:"maximum",params:{comparison: "<=", limit: 65535},message:"must be <= 65535"}];
return false;
}
else {
if(data12 < 1 || isNaN(data12)){
validate21.errors = [{instancePath:instancePath+"/image/h",schemaPath:"#/properties/image/properties/h/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"}];
return false;
}
}
}
}
var valid5 = _errs30 === errors;
}
else {
var valid5 = true;
}
}
}
}
}
}
else {
validate21.errors = [{instancePath:instancePath+"/image",schemaPath:"#/properties/image/type",keyword:"type",params:{type: "object"},message:"must be object"}];
return false;
}
}
var valid0 = _errs23 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.formats !== undefined && func0.call(data, "formats")){
let data13 = data.formats;
const _errs32 = errors;
if(errors === _errs32){
if(Array.isArray(data13)){
if(data13.length > 65536){
validate21.errors = [{instancePath:instancePath+"/formats",schemaPath:"#/properties/formats/maxItems",keyword:"maxItems",params:{limit: 65536},message:"must NOT have more than 65536 items"}];
return false;
}
else {
var valid6 = true;
const len0 = data13.length;
for(let i0=0; i0<len0; i0++){
let data14 = data13[i0];
const _errs34 = errors;
if(errors === _errs34){
if(data14 && typeof data14 == "object" && !Array.isArray(data14)){
if(Object.keys(data14).length < 3){
validate21.errors = [{instancePath:instancePath+"/formats/" + i0,schemaPath:"#/properties/formats/items/minProperties",keyword:"minProperties",params:{limit: 3},message:"must NOT have fewer than 3 properties"}];
return false;
}
else {
let missing2;
if((((data14.start === undefined) || (!(func0.call(data14, "start")))) && (missing2 = "start")) || (((data14.end === undefined) || (!(func0.call(data14, "end")))) && (missing2 = "end"))){
validate21.errors = [{instancePath:instancePath+"/formats/" + i0,schemaPath:"#/properties/formats/items/required",keyword:"required",params:{missingProperty: missing2},message:"must have required property '"+missing2+"'"}];
return false;
}
else {
const _errs36 = errors;
for(const key2 of Object.keys(data14)){
if(!(((((key2 === "start") || (key2 === "end")) || (key2 === "bold")) || (key2 === "italic")) || (key2 === "underline"))){
validate21.errors = [{instancePath:instancePath+"/formats/" + i0,schemaPath:"#/properties/formats/items/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key2},message:"must NOT have additional properties"}];
return false;
break;
}
}
if(_errs36 === errors){
if(data14.start !== undefined && func0.call(data14, "start")){
let data15 = data14.start;
const _errs37 = errors;
if(!(((typeof data15 == "number") && (!(data15 % 1) && !isNaN(data15))) && (isFinite(data15)))){
validate21.errors = [{instancePath:instancePath+"/formats/" + i0+"/start",schemaPath:"#/properties/formats/items/properties/start/type",keyword:"type",params:{type: "integer"},message:"must be integer"}];
return false;
}
if(errors === _errs37){
if((typeof data15 == "number") && (isFinite(data15))){
if(data15 < 0 || isNaN(data15)){
validate21.errors = [{instancePath:instancePath+"/formats/" + i0+"/start",schemaPath:"#/properties/formats/items/properties/start/minimum",keyword:"minimum",params:{comparison: ">=", limit: 0},message:"must be >= 0"}];
return false;
}
}
}
var valid7 = _errs37 === errors;
}
else {
var valid7 = true;
}
if(valid7){
if(data14.end !== undefined && func0.call(data14, "end")){
let data16 = data14.end;
const _errs39 = errors;
if(!(((typeof data16 == "number") && (!(data16 % 1) && !isNaN(data16))) && (isFinite(data16)))){
validate21.errors = [{instancePath:instancePath+"/formats/" + i0+"/end",schemaPath:"#/properties/formats/items/properties/end/type",keyword:"type",params:{type: "integer"},message:"must be integer"}];
return false;
}
if(errors === _errs39){
if((typeof data16 == "number") && (isFinite(data16))){
if(data16 < 1 || isNaN(data16)){
validate21.errors = [{instancePath:instancePath+"/formats/" + i0+"/end",schemaPath:"#/properties/formats/items/properties/end/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"}];
return false;
}
}
}
var valid7 = _errs39 === errors;
}
else {
var valid7 = true;
}
if(valid7){
if(data14.bold !== undefined && func0.call(data14, "bold")){
const _errs41 = errors;
if(true !== data14.bold){
validate21.errors = [{instancePath:instancePath+"/formats/" + i0+"/bold",schemaPath:"#/properties/formats/items/properties/bold/const",keyword:"const",params:{allowedValue: true},message:"must be equal to constant"}];
return false;
}
var valid7 = _errs41 === errors;
}
else {
var valid7 = true;
}
if(valid7){
if(data14.italic !== undefined && func0.call(data14, "italic")){
const _errs42 = errors;
if(true !== data14.italic){
validate21.errors = [{instancePath:instancePath+"/formats/" + i0+"/italic",schemaPath:"#/properties/formats/items/properties/italic/const",keyword:"const",params:{allowedValue: true},message:"must be equal to constant"}];
return false;
}
var valid7 = _errs42 === errors;
}
else {
var valid7 = true;
}
if(valid7){
if(data14.underline !== undefined && func0.call(data14, "underline")){
const _errs43 = errors;
if(true !== data14.underline){
validate21.errors = [{instancePath:instancePath+"/formats/" + i0+"/underline",schemaPath:"#/properties/formats/items/properties/underline/const",keyword:"const",params:{allowedValue: true},message:"must be equal to constant"}];
return false;
}
var valid7 = _errs43 === errors;
}
else {
var valid7 = true;
}
}
}
}
}
}
}
}
}
else {
validate21.errors = [{instancePath:instancePath+"/formats/" + i0,schemaPath:"#/properties/formats/items/type",keyword:"type",params:{type: "object"},message:"must be object"}];
return false;
}
}
var valid6 = _errs34 === errors;
if(!valid6){
break;
}
}
}
}
else {
validate21.errors = [{instancePath:instancePath+"/formats",schemaPath:"#/properties/formats/type",keyword:"type",params:{type: "array"},message:"must be array"}];
return false;
}
}
var valid0 = _errs32 === errors;
}
else {
var valid0 = true;
}
}
}
}
}
}
}
}
}
}
}
}
}
}
else {
validate21.errors = [{instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"}];
return false;
}
}
validate21.errors = vErrors;
return errors === 0;
}
validate21.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema39 = {"type":"object","required":["from","to"],"additionalProperties":false,"properties":{"from":{"$ref":"#/$defs/id"},"to":{"$ref":"#/$defs/id"},"aiProtected":{"type":"boolean"},"color":{"$ref":"#/$defs/color"}}};

function validate23(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate23.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(errors === 0){
if(data && typeof data == "object" && !Array.isArray(data)){
let missing0;
if((((data.from === undefined) || (!(func0.call(data, "from")))) && (missing0 = "from")) || (((data.to === undefined) || (!(func0.call(data, "to")))) && (missing0 = "to"))){
validate23.errors = [{instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: missing0},message:"must have required property '"+missing0+"'"}];
return false;
}
else {
const _errs1 = errors;
for(const key0 of Object.keys(data)){
if(!((((key0 === "from") || (key0 === "to")) || (key0 === "aiProtected")) || (key0 === "color"))){
validate23.errors = [{instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"}];
return false;
break;
}
}
if(_errs1 === errors){
if(data.from !== undefined && func0.call(data, "from")){
let data0 = data.from;
const _errs2 = errors;
const _errs3 = errors;
if(errors === _errs3){
if(typeof data0 === "string"){
if(!pattern4.test(data0)){
validate23.errors = [{instancePath:instancePath+"/from",schemaPath:"#/$defs/id/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z][A-Za-z0-9_-]{0,63}$"+"\""}];
return false;
}
}
else {
validate23.errors = [{instancePath:instancePath+"/from",schemaPath:"#/$defs/id/type",keyword:"type",params:{type: "string"},message:"must be string"}];
return false;
}
}
var valid0 = _errs2 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.to !== undefined && func0.call(data, "to")){
let data1 = data.to;
const _errs5 = errors;
const _errs6 = errors;
if(errors === _errs6){
if(typeof data1 === "string"){
if(!pattern4.test(data1)){
validate23.errors = [{instancePath:instancePath+"/to",schemaPath:"#/$defs/id/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z][A-Za-z0-9_-]{0,63}$"+"\""}];
return false;
}
}
else {
validate23.errors = [{instancePath:instancePath+"/to",schemaPath:"#/$defs/id/type",keyword:"type",params:{type: "string"},message:"must be string"}];
return false;
}
}
var valid0 = _errs5 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.aiProtected !== undefined && func0.call(data, "aiProtected")){
const _errs8 = errors;
if(typeof data.aiProtected !== "boolean"){
validate23.errors = [{instancePath:instancePath+"/aiProtected",schemaPath:"#/properties/aiProtected/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"}];
return false;
}
var valid0 = _errs8 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.color !== undefined && func0.call(data, "color")){
let data3 = data.color;
const _errs10 = errors;
if(typeof data3 !== "string"){
validate23.errors = [{instancePath:instancePath+"/color",schemaPath:"#/$defs/color/type",keyword:"type",params:{type: "string"},message:"must be string"}];
return false;
}
if(!((((((((((((data3 === "black") || (data3 === "grey")) || (data3 === "light-violet")) || (data3 === "violet")) || (data3 === "blue")) || (data3 === "light-blue")) || (data3 === "yellow")) || (data3 === "orange")) || (data3 === "green")) || (data3 === "light-green")) || (data3 === "light-red")) || (data3 === "red"))){
validate23.errors = [{instancePath:instancePath+"/color",schemaPath:"#/$defs/color/enum",keyword:"enum",params:{allowedValues: schema36.enum},message:"must be equal to one of the allowed values"}];
return false;
}
var valid0 = _errs10 === errors;
}
else {
var valid0 = true;
}
}
}
}
}
}
}
else {
validate23.errors = [{instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"}];
return false;
}
}
validate23.errors = vErrors;
return errors === 0;
}
validate23.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema44 = {"type":"object","required":["members","x","y","layout"],"additionalProperties":false,"properties":{"members":{"type":"array","minItems":2,"uniqueItems":true,"items":{"type":"string","$ref":"#/$defs/id"}},"x":{"$ref":"#/$defs/coordinate"},"y":{"$ref":"#/$defs/coordinate"},"layout":{"type":"string","enum":["tree","graph","none"]},"offsets":{"type":"object","propertyNames":{"$ref":"#/$defs/id"},"additionalProperties":{"type":"object","required":["x","y"],"additionalProperties":false,"properties":{"x":{"$ref":"#/$defs/coordinate"},"y":{"$ref":"#/$defs/coordinate"}}}},"order":{"type":"object","required":["roots","children"],"additionalProperties":false,"properties":{"roots":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/id"}},"children":{"type":"object","propertyNames":{"$ref":"#/$defs/id"},"additionalProperties":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/id"}}}}}},"if":{"properties":{"layout":{"const":"tree"}}},"then":{"required":["order"],"properties":{"order":true}},"else":{"properties":{"order":false}}};
const func27 = require("ajv/dist/runtime/equal").default;

function validate25(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate25.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
const _errs1 = errors;
let valid0 = true;
const _errs2 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.layout !== undefined && func0.call(data, "layout")){
if("tree" !== data.layout){
const err0 = {};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
}
var _valid0 = _errs2 === errors;
errors = _errs1;
if(vErrors !== null){
if(_errs1){
vErrors.length = _errs1;
}
else {
vErrors = null;
}
}
let ifClause0;
if(_valid0){
const _errs4 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
let missing0;
if(((data.order === undefined) || (!(func0.call(data, "order")))) && (missing0 = "order")){
validate25.errors = [{instancePath,schemaPath:"#/then/required",keyword:"required",params:{missingProperty: missing0},message:"must have required property '"+missing0+"'"}];
return false;
}
}
var _valid0 = _errs4 === errors;
valid0 = _valid0;
if(valid0){
var props0 = {};
props0.order = true;
props0.layout = true;
}
ifClause0 = "then";
}
else {
const _errs5 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.order !== undefined && func0.call(data, "order")){
validate25.errors = [{instancePath:instancePath+"/order",schemaPath:"#/else/properties/order/false schema",keyword:"false schema",params:{},message:"boolean schema is false"}];
return false;
}
}
var _valid0 = _errs5 === errors;
valid0 = _valid0;
if(valid0){
if(props0 !== true){
props0 = props0 || {};
props0.order = true;
}
}
ifClause0 = "else";
}
if(!valid0){
const err1 = {instancePath,schemaPath:"#/if",keyword:"if",params:{failingKeyword: ifClause0},message:"must match \""+ifClause0+"\" schema"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
validate25.errors = vErrors;
return false;
}
if(errors === 0){
if(data && typeof data == "object" && !Array.isArray(data)){
let missing1;
if((((((data.members === undefined) || (!(func0.call(data, "members")))) && (missing1 = "members")) || (((data.x === undefined) || (!(func0.call(data, "x")))) && (missing1 = "x"))) || (((data.y === undefined) || (!(func0.call(data, "y")))) && (missing1 = "y"))) || (((data.layout === undefined) || (!(func0.call(data, "layout")))) && (missing1 = "layout"))){
validate25.errors = [{instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: missing1},message:"must have required property '"+missing1+"'"}];
return false;
}
else {
const _errs6 = errors;
for(const key0 of Object.keys(data)){
if(!((((((key0 === "members") || (key0 === "x")) || (key0 === "y")) || (key0 === "layout")) || (key0 === "offsets")) || (key0 === "order"))){
validate25.errors = [{instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"}];
return false;
break;
}
}
if(_errs6 === errors){
if(data.members !== undefined && func0.call(data, "members")){
let data2 = data.members;
const _errs7 = errors;
if(errors === _errs7){
if(Array.isArray(data2)){
if(data2.length < 2){
validate25.errors = [{instancePath:instancePath+"/members",schemaPath:"#/properties/members/minItems",keyword:"minItems",params:{limit: 2},message:"must NOT have fewer than 2 items"}];
return false;
}
else {
var valid4 = true;
const len0 = data2.length;
for(let i0=0; i0<len0; i0++){
let data3 = data2[i0];
const _errs9 = errors;
if(typeof data3 !== "string"){
validate25.errors = [{instancePath:instancePath+"/members/" + i0,schemaPath:"#/properties/members/items/type",keyword:"type",params:{type: "string"},message:"must be string"}];
return false;
}
const _errs10 = errors;
if(errors === _errs10){
if(typeof data3 === "string"){
if(!pattern4.test(data3)){
validate25.errors = [{instancePath:instancePath+"/members/" + i0,schemaPath:"#/$defs/id/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z][A-Za-z0-9_-]{0,63}$"+"\""}];
return false;
}
}
else {
validate25.errors = [{instancePath:instancePath+"/members/" + i0,schemaPath:"#/$defs/id/type",keyword:"type",params:{type: "string"},message:"must be string"}];
return false;
}
}
var valid4 = _errs9 === errors;
if(!valid4){
break;
}
}
if(valid4){
let i1 = data2.length;
let j0;
if(i1 > 1){
const indices0 = {};
for(;i1--;){
let item0 = data2[i1];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
validate25.errors = [{instancePath:instancePath+"/members",schemaPath:"#/properties/members/uniqueItems",keyword:"uniqueItems",params:{i: i1, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i1+" are identical)"}];
return false;
break;
}
indices0[item0] = i1;
}
}
}
}
}
else {
validate25.errors = [{instancePath:instancePath+"/members",schemaPath:"#/properties/members/type",keyword:"type",params:{type: "array"},message:"must be array"}];
return false;
}
}
var valid3 = _errs7 === errors;
}
else {
var valid3 = true;
}
if(valid3){
if(data.x !== undefined && func0.call(data, "x")){
let data4 = data.x;
const _errs13 = errors;
const _errs14 = errors;
if(errors === _errs14){
if((typeof data4 == "number") && (isFinite(data4))){
if(data4 > 1000000 || isNaN(data4)){
validate25.errors = [{instancePath:instancePath+"/x",schemaPath:"#/$defs/coordinate/maximum",keyword:"maximum",params:{comparison: "<=", limit: 1000000},message:"must be <= 1000000"}];
return false;
}
else {
if(data4 < -1000000 || isNaN(data4)){
validate25.errors = [{instancePath:instancePath+"/x",schemaPath:"#/$defs/coordinate/minimum",keyword:"minimum",params:{comparison: ">=", limit: -1000000},message:"must be >= -1000000"}];
return false;
}
}
}
else {
validate25.errors = [{instancePath:instancePath+"/x",schemaPath:"#/$defs/coordinate/type",keyword:"type",params:{type: "number"},message:"must be number"}];
return false;
}
}
var valid3 = _errs13 === errors;
}
else {
var valid3 = true;
}
if(valid3){
if(data.y !== undefined && func0.call(data, "y")){
let data5 = data.y;
const _errs16 = errors;
const _errs17 = errors;
if(errors === _errs17){
if((typeof data5 == "number") && (isFinite(data5))){
if(data5 > 1000000 || isNaN(data5)){
validate25.errors = [{instancePath:instancePath+"/y",schemaPath:"#/$defs/coordinate/maximum",keyword:"maximum",params:{comparison: "<=", limit: 1000000},message:"must be <= 1000000"}];
return false;
}
else {
if(data5 < -1000000 || isNaN(data5)){
validate25.errors = [{instancePath:instancePath+"/y",schemaPath:"#/$defs/coordinate/minimum",keyword:"minimum",params:{comparison: ">=", limit: -1000000},message:"must be >= -1000000"}];
return false;
}
}
}
else {
validate25.errors = [{instancePath:instancePath+"/y",schemaPath:"#/$defs/coordinate/type",keyword:"type",params:{type: "number"},message:"must be number"}];
return false;
}
}
var valid3 = _errs16 === errors;
}
else {
var valid3 = true;
}
if(valid3){
if(data.layout !== undefined && func0.call(data, "layout")){
let data6 = data.layout;
const _errs19 = errors;
if(typeof data6 !== "string"){
validate25.errors = [{instancePath:instancePath+"/layout",schemaPath:"#/properties/layout/type",keyword:"type",params:{type: "string"},message:"must be string"}];
return false;
}
if(!(((data6 === "tree") || (data6 === "graph")) || (data6 === "none"))){
validate25.errors = [{instancePath:instancePath+"/layout",schemaPath:"#/properties/layout/enum",keyword:"enum",params:{allowedValues: schema44.properties.layout.enum},message:"must be equal to one of the allowed values"}];
return false;
}
var valid3 = _errs19 === errors;
}
else {
var valid3 = true;
}
if(valid3){
if(data.offsets !== undefined && func0.call(data, "offsets")){
let data7 = data.offsets;
const _errs21 = errors;
if(errors === _errs21){
if(data7 && typeof data7 == "object" && !Array.isArray(data7)){
for(const key1 of Object.keys(data7)){
const _errs23 = errors;
const _errs24 = errors;
if(errors === _errs24){
if(typeof key1 === "string"){
if(!pattern4.test(key1)){
const err2 = {instancePath:instancePath+"/offsets",schemaPath:"#/$defs/id/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z][A-Za-z0-9_-]{0,63}$"+"\"",propertyName:key1};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
else {
const err3 = {instancePath:instancePath+"/offsets",schemaPath:"#/$defs/id/type",keyword:"type",params:{type: "string"},message:"must be string",propertyName:key1};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
var valid9 = _errs23 === errors;
if(!valid9){
const err4 = {instancePath:instancePath+"/offsets",schemaPath:"#/properties/offsets/propertyNames",keyword:"propertyNames",params:{propertyName: key1},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
validate25.errors = vErrors;
return false;
break;
}
}
if(valid9){
for(const key2 of Object.keys(data7)){
let data8 = data7[key2];
const _errs27 = errors;
if(errors === _errs27){
if(data8 && typeof data8 == "object" && !Array.isArray(data8)){
let missing2;
if((((data8.x === undefined) || (!(func0.call(data8, "x")))) && (missing2 = "x")) || (((data8.y === undefined) || (!(func0.call(data8, "y")))) && (missing2 = "y"))){
validate25.errors = [{instancePath:instancePath+"/offsets/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/offsets/additionalProperties/required",keyword:"required",params:{missingProperty: missing2},message:"must have required property '"+missing2+"'"}];
return false;
}
else {
const _errs29 = errors;
for(const key3 of Object.keys(data8)){
if(!((key3 === "x") || (key3 === "y"))){
validate25.errors = [{instancePath:instancePath+"/offsets/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/offsets/additionalProperties/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key3},message:"must NOT have additional properties"}];
return false;
break;
}
}
if(_errs29 === errors){
if(data8.x !== undefined && func0.call(data8, "x")){
let data9 = data8.x;
const _errs30 = errors;
const _errs31 = errors;
if(errors === _errs31){
if((typeof data9 == "number") && (isFinite(data9))){
if(data9 > 1000000 || isNaN(data9)){
validate25.errors = [{instancePath:instancePath+"/offsets/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/x",schemaPath:"#/$defs/coordinate/maximum",keyword:"maximum",params:{comparison: "<=", limit: 1000000},message:"must be <= 1000000"}];
return false;
}
else {
if(data9 < -1000000 || isNaN(data9)){
validate25.errors = [{instancePath:instancePath+"/offsets/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/x",schemaPath:"#/$defs/coordinate/minimum",keyword:"minimum",params:{comparison: ">=", limit: -1000000},message:"must be >= -1000000"}];
return false;
}
}
}
else {
validate25.errors = [{instancePath:instancePath+"/offsets/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/x",schemaPath:"#/$defs/coordinate/type",keyword:"type",params:{type: "number"},message:"must be number"}];
return false;
}
}
var valid12 = _errs30 === errors;
}
else {
var valid12 = true;
}
if(valid12){
if(data8.y !== undefined && func0.call(data8, "y")){
let data10 = data8.y;
const _errs33 = errors;
const _errs34 = errors;
if(errors === _errs34){
if((typeof data10 == "number") && (isFinite(data10))){
if(data10 > 1000000 || isNaN(data10)){
validate25.errors = [{instancePath:instancePath+"/offsets/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/y",schemaPath:"#/$defs/coordinate/maximum",keyword:"maximum",params:{comparison: "<=", limit: 1000000},message:"must be <= 1000000"}];
return false;
}
else {
if(data10 < -1000000 || isNaN(data10)){
validate25.errors = [{instancePath:instancePath+"/offsets/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/y",schemaPath:"#/$defs/coordinate/minimum",keyword:"minimum",params:{comparison: ">=", limit: -1000000},message:"must be >= -1000000"}];
return false;
}
}
}
else {
validate25.errors = [{instancePath:instancePath+"/offsets/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/y",schemaPath:"#/$defs/coordinate/type",keyword:"type",params:{type: "number"},message:"must be number"}];
return false;
}
}
var valid12 = _errs33 === errors;
}
else {
var valid12 = true;
}
}
}
}
}
else {
validate25.errors = [{instancePath:instancePath+"/offsets/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/offsets/additionalProperties/type",keyword:"type",params:{type: "object"},message:"must be object"}];
return false;
}
}
var valid11 = _errs27 === errors;
if(!valid11){
break;
}
}
}
}
else {
validate25.errors = [{instancePath:instancePath+"/offsets",schemaPath:"#/properties/offsets/type",keyword:"type",params:{type: "object"},message:"must be object"}];
return false;
}
}
var valid3 = _errs21 === errors;
}
else {
var valid3 = true;
}
if(valid3){
if(data.order !== undefined && func0.call(data, "order")){
let data11 = data.order;
const _errs36 = errors;
if(errors === _errs36){
if(data11 && typeof data11 == "object" && !Array.isArray(data11)){
let missing3;
if((((data11.roots === undefined) || (!(func0.call(data11, "roots")))) && (missing3 = "roots")) || (((data11.children === undefined) || (!(func0.call(data11, "children")))) && (missing3 = "children"))){
validate25.errors = [{instancePath:instancePath+"/order",schemaPath:"#/properties/order/required",keyword:"required",params:{missingProperty: missing3},message:"must have required property '"+missing3+"'"}];
return false;
}
else {
const _errs38 = errors;
for(const key4 of Object.keys(data11)){
if(!((key4 === "roots") || (key4 === "children"))){
validate25.errors = [{instancePath:instancePath+"/order",schemaPath:"#/properties/order/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key4},message:"must NOT have additional properties"}];
return false;
break;
}
}
if(_errs38 === errors){
if(data11.roots !== undefined && func0.call(data11, "roots")){
let data12 = data11.roots;
const _errs39 = errors;
if(errors === _errs39){
if(Array.isArray(data12)){
if(data12.length < 1){
validate25.errors = [{instancePath:instancePath+"/order/roots",schemaPath:"#/properties/order/properties/roots/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"}];
return false;
}
else {
var valid16 = true;
const len1 = data12.length;
for(let i2=0; i2<len1; i2++){
let data13 = data12[i2];
const _errs41 = errors;
const _errs42 = errors;
if(errors === _errs42){
if(typeof data13 === "string"){
if(!pattern4.test(data13)){
validate25.errors = [{instancePath:instancePath+"/order/roots/" + i2,schemaPath:"#/$defs/id/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z][A-Za-z0-9_-]{0,63}$"+"\""}];
return false;
}
}
else {
validate25.errors = [{instancePath:instancePath+"/order/roots/" + i2,schemaPath:"#/$defs/id/type",keyword:"type",params:{type: "string"},message:"must be string"}];
return false;
}
}
var valid16 = _errs41 === errors;
if(!valid16){
break;
}
}
if(valid16){
let i3 = data12.length;
let j1;
if(i3 > 1){
outer0:
for(;i3--;){
for(j1 = i3; j1--;){
if(func27(data12[i3], data12[j1])){
validate25.errors = [{instancePath:instancePath+"/order/roots",schemaPath:"#/properties/order/properties/roots/uniqueItems",keyword:"uniqueItems",params:{i: i3, j: j1},message:"must NOT have duplicate items (items ## "+j1+" and "+i3+" are identical)"}];
return false;
break outer0;
}
}
}
}
}
}
}
else {
validate25.errors = [{instancePath:instancePath+"/order/roots",schemaPath:"#/properties/order/properties/roots/type",keyword:"type",params:{type: "array"},message:"must be array"}];
return false;
}
}
var valid15 = _errs39 === errors;
}
else {
var valid15 = true;
}
if(valid15){
if(data11.children !== undefined && func0.call(data11, "children")){
let data14 = data11.children;
const _errs44 = errors;
if(errors === _errs44){
if(data14 && typeof data14 == "object" && !Array.isArray(data14)){
for(const key5 of Object.keys(data14)){
const _errs46 = errors;
const _errs47 = errors;
if(errors === _errs47){
if(typeof key5 === "string"){
if(!pattern4.test(key5)){
const err5 = {instancePath:instancePath+"/order/children",schemaPath:"#/$defs/id/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z][A-Za-z0-9_-]{0,63}$"+"\"",propertyName:key5};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/order/children",schemaPath:"#/$defs/id/type",keyword:"type",params:{type: "string"},message:"must be string",propertyName:key5};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
var valid19 = _errs46 === errors;
if(!valid19){
const err7 = {instancePath:instancePath+"/order/children",schemaPath:"#/properties/order/properties/children/propertyNames",keyword:"propertyNames",params:{propertyName: key5},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
validate25.errors = vErrors;
return false;
break;
}
}
if(valid19){
for(const key6 of Object.keys(data14)){
let data15 = data14[key6];
const _errs50 = errors;
if(errors === _errs50){
if(Array.isArray(data15)){
if(data15.length < 1){
validate25.errors = [{instancePath:instancePath+"/order/children/" + key6.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/order/properties/children/additionalProperties/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"}];
return false;
}
else {
var valid22 = true;
const len2 = data15.length;
for(let i4=0; i4<len2; i4++){
let data16 = data15[i4];
const _errs52 = errors;
const _errs53 = errors;
if(errors === _errs53){
if(typeof data16 === "string"){
if(!pattern4.test(data16)){
validate25.errors = [{instancePath:instancePath+"/order/children/" + key6.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i4,schemaPath:"#/$defs/id/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z][A-Za-z0-9_-]{0,63}$"+"\""}];
return false;
}
}
else {
validate25.errors = [{instancePath:instancePath+"/order/children/" + key6.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i4,schemaPath:"#/$defs/id/type",keyword:"type",params:{type: "string"},message:"must be string"}];
return false;
}
}
var valid22 = _errs52 === errors;
if(!valid22){
break;
}
}
if(valid22){
let i5 = data15.length;
let j2;
if(i5 > 1){
outer1:
for(;i5--;){
for(j2 = i5; j2--;){
if(func27(data15[i5], data15[j2])){
validate25.errors = [{instancePath:instancePath+"/order/children/" + key6.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/order/properties/children/additionalProperties/uniqueItems",keyword:"uniqueItems",params:{i: i5, j: j2},message:"must NOT have duplicate items (items ## "+j2+" and "+i5+" are identical)"}];
return false;
break outer1;
}
}
}
}
}
}
}
else {
validate25.errors = [{instancePath:instancePath+"/order/children/" + key6.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/order/properties/children/additionalProperties/type",keyword:"type",params:{type: "array"},message:"must be array"}];
return false;
}
}
var valid21 = _errs50 === errors;
if(!valid21){
break;
}
}
}
}
else {
validate25.errors = [{instancePath:instancePath+"/order/children",schemaPath:"#/properties/order/properties/children/type",keyword:"type",params:{type: "object"},message:"must be object"}];
return false;
}
}
var valid15 = _errs44 === errors;
}
else {
var valid15 = true;
}
}
}
}
}
else {
validate25.errors = [{instancePath:instancePath+"/order",schemaPath:"#/properties/order/type",keyword:"type",params:{type: "object"},message:"must be object"}];
return false;
}
}
var valid3 = _errs36 === errors;
}
else {
var valid3 = true;
}
}
}
}
}
}
}
}
}
else {
validate25.errors = [{instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"}];
return false;
}
}
validate25.errors = vErrors;
return errors === 0;
}
validate25.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


function validate20(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate20.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(errors === 0){
if(data && typeof data == "object" && !Array.isArray(data)){
let missing0;
if(((((data.schemaVersion === undefined) || (!(func0.call(data, "schemaVersion")))) && (missing0 = "schemaVersion")) || (((data.boxes === undefined) || (!(func0.call(data, "boxes")))) && (missing0 = "boxes"))) || (((data.arrows === undefined) || (!(func0.call(data, "arrows")))) && (missing0 = "arrows"))){
validate20.errors = [{instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: missing0},message:"must have required property '"+missing0+"'"}];
return false;
}
else {
const _errs1 = errors;
for(const key0 of Object.keys(data)){
if(!(((((key0 === "schemaVersion") || (key0 === "boxes")) || (key0 === "arrows")) || (key0 === "trees")) || (key0 === "detached"))){
validate20.errors = [{instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"}];
return false;
break;
}
}
if(_errs1 === errors){
if(data.schemaVersion !== undefined && func0.call(data, "schemaVersion")){
let data0 = data.schemaVersion;
const _errs2 = errors;
if(!(((typeof data0 == "number") && (!(data0 % 1) && !isNaN(data0))) && (isFinite(data0)))){
validate20.errors = [{instancePath:instancePath+"/schemaVersion",schemaPath:"#/properties/schemaVersion/type",keyword:"type",params:{type: "integer"},message:"must be integer"}];
return false;
}
if(2 !== data0){
validate20.errors = [{instancePath:instancePath+"/schemaVersion",schemaPath:"#/properties/schemaVersion/const",keyword:"const",params:{allowedValue: 2},message:"must be equal to constant"}];
return false;
}
var valid0 = _errs2 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.boxes !== undefined && func0.call(data, "boxes")){
let data1 = data.boxes;
const _errs4 = errors;
if(errors === _errs4){
if(data1 && typeof data1 == "object" && !Array.isArray(data1)){
for(const key1 of Object.keys(data1)){
const _errs6 = errors;
const _errs7 = errors;
if(errors === _errs7){
if(typeof key1 === "string"){
if(!pattern4.test(key1)){
const err0 = {instancePath:instancePath+"/boxes",schemaPath:"#/$defs/id/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z][A-Za-z0-9_-]{0,63}$"+"\"",propertyName:key1};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
else {
const err1 = {instancePath:instancePath+"/boxes",schemaPath:"#/$defs/id/type",keyword:"type",params:{type: "string"},message:"must be string",propertyName:key1};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
var valid1 = _errs6 === errors;
if(!valid1){
const err2 = {instancePath:instancePath+"/boxes",schemaPath:"#/properties/boxes/propertyNames",keyword:"propertyNames",params:{propertyName: key1},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
validate20.errors = vErrors;
return false;
break;
}
}
if(valid1){
for(const key2 of Object.keys(data1)){
const _errs10 = errors;
if(!(validate21(data1[key2], {instancePath:instancePath+"/boxes/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"),parentData:data1,parentDataProperty:key2,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate21.errors : vErrors.concat(validate21.errors);
errors = vErrors.length;
}
var valid3 = _errs10 === errors;
if(!valid3){
break;
}
}
}
}
else {
validate20.errors = [{instancePath:instancePath+"/boxes",schemaPath:"#/properties/boxes/type",keyword:"type",params:{type: "object"},message:"must be object"}];
return false;
}
}
var valid0 = _errs4 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.arrows !== undefined && func0.call(data, "arrows")){
let data3 = data.arrows;
const _errs11 = errors;
if(errors === _errs11){
if(data3 && typeof data3 == "object" && !Array.isArray(data3)){
for(const key3 of Object.keys(data3)){
const _errs13 = errors;
const _errs14 = errors;
if(errors === _errs14){
if(typeof key3 === "string"){
if(!pattern4.test(key3)){
const err3 = {instancePath:instancePath+"/arrows",schemaPath:"#/$defs/id/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z][A-Za-z0-9_-]{0,63}$"+"\"",propertyName:key3};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
else {
const err4 = {instancePath:instancePath+"/arrows",schemaPath:"#/$defs/id/type",keyword:"type",params:{type: "string"},message:"must be string",propertyName:key3};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
var valid4 = _errs13 === errors;
if(!valid4){
const err5 = {instancePath:instancePath+"/arrows",schemaPath:"#/properties/arrows/propertyNames",keyword:"propertyNames",params:{propertyName: key3},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
validate20.errors = vErrors;
return false;
break;
}
}
if(valid4){
for(const key4 of Object.keys(data3)){
const _errs17 = errors;
if(!(validate23(data3[key4], {instancePath:instancePath+"/arrows/" + key4.replace(/~/g, "~0").replace(/\//g, "~1"),parentData:data3,parentDataProperty:key4,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate23.errors : vErrors.concat(validate23.errors);
errors = vErrors.length;
}
var valid6 = _errs17 === errors;
if(!valid6){
break;
}
}
}
}
else {
validate20.errors = [{instancePath:instancePath+"/arrows",schemaPath:"#/properties/arrows/type",keyword:"type",params:{type: "object"},message:"must be object"}];
return false;
}
}
var valid0 = _errs11 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.trees !== undefined && func0.call(data, "trees")){
let data5 = data.trees;
const _errs18 = errors;
if(errors === _errs18){
if(data5 && typeof data5 == "object" && !Array.isArray(data5)){
for(const key5 of Object.keys(data5)){
const _errs20 = errors;
const _errs21 = errors;
if(errors === _errs21){
if(typeof key5 === "string"){
if(!pattern4.test(key5)){
const err6 = {instancePath:instancePath+"/trees",schemaPath:"#/$defs/id/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z][A-Za-z0-9_-]{0,63}$"+"\"",propertyName:key5};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
else {
const err7 = {instancePath:instancePath+"/trees",schemaPath:"#/$defs/id/type",keyword:"type",params:{type: "string"},message:"must be string",propertyName:key5};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
var valid7 = _errs20 === errors;
if(!valid7){
const err8 = {instancePath:instancePath+"/trees",schemaPath:"#/properties/trees/propertyNames",keyword:"propertyNames",params:{propertyName: key5},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
validate20.errors = vErrors;
return false;
break;
}
}
if(valid7){
for(const key6 of Object.keys(data5)){
const _errs24 = errors;
if(!(validate25(data5[key6], {instancePath:instancePath+"/trees/" + key6.replace(/~/g, "~0").replace(/\//g, "~1"),parentData:data5,parentDataProperty:key6,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate25.errors : vErrors.concat(validate25.errors);
errors = vErrors.length;
}
var valid9 = _errs24 === errors;
if(!valid9){
break;
}
}
}
}
else {
validate20.errors = [{instancePath:instancePath+"/trees",schemaPath:"#/properties/trees/type",keyword:"type",params:{type: "object"},message:"must be object"}];
return false;
}
}
var valid0 = _errs18 === errors;
}
else {
var valid0 = true;
}
if(valid0){
if(data.detached !== undefined && func0.call(data, "detached")){
let data7 = data.detached;
const _errs25 = errors;
if(errors === _errs25){
if(data7 && typeof data7 == "object" && !Array.isArray(data7)){
for(const key7 of Object.keys(data7)){
const _errs27 = errors;
const _errs28 = errors;
if(errors === _errs28){
if(typeof key7 === "string"){
if(!pattern4.test(key7)){
const err9 = {instancePath:instancePath+"/detached",schemaPath:"#/$defs/id/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z][A-Za-z0-9_-]{0,63}$"+"\"",propertyName:key7};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
else {
const err10 = {instancePath:instancePath+"/detached",schemaPath:"#/$defs/id/type",keyword:"type",params:{type: "string"},message:"must be string",propertyName:key7};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
var valid10 = _errs27 === errors;
if(!valid10){
const err11 = {instancePath:instancePath+"/detached",schemaPath:"#/properties/detached/propertyNames",keyword:"propertyNames",params:{propertyName: key7},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
validate20.errors = vErrors;
return false;
break;
}
}
if(valid10){
for(const key8 of Object.keys(data7)){
const _errs31 = errors;
if(!(validate21(data7[key8], {instancePath:instancePath+"/detached/" + key8.replace(/~/g, "~0").replace(/\//g, "~1"),parentData:data7,parentDataProperty:key8,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate21.errors : vErrors.concat(validate21.errors);
errors = vErrors.length;
}
var valid12 = _errs31 === errors;
if(!valid12){
break;
}
}
}
}
else {
validate20.errors = [{instancePath:instancePath+"/detached",schemaPath:"#/properties/detached/type",keyword:"type",params:{type: "object"},message:"must be object"}];
return false;
}
}
var valid0 = _errs25 === errors;
}
else {
var valid0 = true;
}
}
}
}
}
}
}
}
else {
validate20.errors = [{instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"}];
return false;
}
}
validate20.errors = vErrors;
return errors === 0;
}
validate20.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};
