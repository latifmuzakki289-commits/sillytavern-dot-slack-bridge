// SillyTavern server plugin. No automatic connection or sending on load.
import {getConfig} from './config.js';
import {createBridge} from './bridge.js';
export const info={id:'dot-slack-bridge',name:'Dot Slack Bridge',description:'One-turn authenticated local OpenAI-compatible transport to Slack.'};
let instance=null;
export async function init(router){
  // This plugin must reside in SillyTavern/plugins/<repo>; don't bypass user accounts.
  const {getConfigValue}=await import('../../src/util.js');
  if(getConfigValue('enableUserAccounts',false,'boolean'))throw new Error('Dot Slack Bridge refuses multi-user SillyTavern. Use isolated single-user standalone instead.');
  const config=getConfig();
  instance=createBridge(config);await instance.start();
  router.get('/status',(_req,res)=>res.json(instance.status()));
  console.log('Dot Slack Bridge ready on local port '+config.port);
}
export async function exit(){if(instance)await instance.close();instance=null;}
