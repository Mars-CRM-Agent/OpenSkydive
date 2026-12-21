// Probe streaming, image input and tool parsing without observing the desktop or executing tools.
import { installTransport } from './transport.mjs';
import { ChatBrain } from '../src/agent/chat.js';
import { encodePng } from '../src/executor/native/png.js';
import { readModel, checkModel } from './model.mjs';
import { loadConfig } from './safety.mjs';

const model = readModel(loadConfig(new URL('config.json', import.meta.url)).model);
installTransport({model,ui:{},audit:()=>{},isStopping:()=>false});
await checkModel(model);
console.log('Model listed. Checking image input and streamed tool calls...');
const png = encodePng({width:112,height:112,data:Buffer.alloc(112*112*4,255)});
const result = await new ChatBrain(model).turn({
  messages:[{ role:'user',content:[
    {type:'image_url',image_url:{url:'data:image/png;base64,' + png.toString('base64')}},
    {type:'text',text:'Call report_color once with the solid color of the image in English.'}
  ]}],
  tools:[{type:'function',function:{name:'report_color',description:'Report image color',
    parameters:{type:'object',properties:{color:{type:'string'}},required:['color']}}}],
});
const fn = result.toolCalls[0]?.function;
if (fn?.name !== 'report_color' || !/white/i.test(JSON.parse(fn.arguments).color)) {
  throw new Error('Expected report_color(white). Check vision support and the tool parser.');
}
console.log('OK. No desktop operations performed.');
