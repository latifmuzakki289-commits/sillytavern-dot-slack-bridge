import {getConfig} from './config.js';
import {createBridge} from './bridge.js';
const config=getConfig();
const bridge=createBridge(config);
await bridge.start();
console.log('Dot Slack Bridge: http://127.0.0.1:'+config.port+'/v1 (one authorized turn; mode '+config.mode+')');
const shutdown=async()=>{await bridge.close().catch(()=>{});process.exit(0);};
process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
