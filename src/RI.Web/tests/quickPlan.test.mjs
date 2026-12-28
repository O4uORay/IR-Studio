import test from 'node:test'
import assert from 'node:assert/strict'
import {parsePlan, conflicts, daysUntil} from '../src/journal/quickPlan.ts'
const now=new Date(2026,11,27,21,41)
const parse=text=>parsePlan(text,now)
const example='我明天想早上9点开始继续开发IR到中午11点\n下午2点开始继续开发游戏到7点'
test('Ray morning and afternoon inherit day and infer 19:00',()=>{
 const result=parse(example)
 assert.deepEqual(result.map(x=>[x.day,x.start,x.end]),[['2026-12-28','09:00','11:00'],['2026-12-28','14:00','19:00']])
 assert.match(result[0].title,/开发IR/)
 assert.match(result[1].title,/开发游戏/)
})
test('trip, birthday and errand stay distinct',()=>{
 const [b,e,t]=parse('还有一个月生日\n明天早上准备10点出门回老家玩一趟\n另外回家的时候买点零食。')
 assert.equal(b.type,'birthday');assert.equal(b.day,'2027-01-27');assert.equal(b.confirm,true)
 assert.equal(daysUntil('2026-12-27',b.day),31)
 assert.equal(e.start,'10:00');assert.equal(e.end,'');assert.equal(e.day,'2026-12-28')
 assert.equal(t.type,'task');assert.equal(t.parent,e.id);assert.ok(t.title.includes('零食'))
})
test('English and mixed input, AM PM propagation',()=>{
 const [a,b]=parse('Tomorrow work on IR from 9 am to 11 am, then develop the game from 2 to 7 pm')
 assert.equal(a.title,'work on IR');assert.equal(a.start,'09:00');assert.equal(a.end,'11:00')
 assert.equal(b.start,'14:00');assert.equal(b.end,'19:00');assert.equal(b.day,a.day)
 const items=parse('Birthday in a month. Tomorrow at 10 am go home. Also buy some snacks on the way home.')
 assert.equal(items[0].day,'2027-01-27');assert.equal(items[2].parent,items[1].id)
})
test('Chinese numerals, repeat rules, lead and leap boundaries',()=>{
 const [a]=parse('每周一上午九点半画画到十一点，提前十五分钟提醒我')
 assert.equal(a.repeat,'weekly');assert.equal(a.day,'2026-12-28')
 assert.equal(a.start,'09:30');assert.equal(a.end,'11:00');assert.equal(a.lead,15)
 assert.equal(parsePlan('还有一个月生日',new Date(2028,0,31))[0].day,'2028-02-29')
 assert.equal(parse('明天晚上十一点剪辑到凌晨一点')[0].end,'01:00')
})
test('conflicts include earlier overnight, point and adjacent intervals',()=>{
 const [e]=parse(example)
 const normalized={...e,kind:'event',skip:[],until:'',allDay:false}
 assert.equal(conflicts({...e,id:'other',start:'10:00',end:''},[normalized]).length,1)
 assert.equal(conflicts({...e,id:'other',start:'11:00',end:'12:00'},[normalized]).length,0)
 assert.equal(conflicts({...e,id:'other',start:'00:15',end:''},[{...normalized,day:'2026-12-27',start:'23:00',end:'00:30'}]).length,1)
})
test('no fabricated actions from vague or invalid dates',()=>{
 assert.equal(parse('今天终于完成了日志功能')[0].type,'log')
 assert.equal(parse('明天25点回家')[0].confirm,true)
 assert.equal(parse('明天买点牛奶')[0].type,'task')
})
test('spaces in the bilingual editor examples and continuous speech',()=>{
 const [a,b]=parse('明早 9 点到 11 点开发 IR，下午 2 点到 7 点开发游戏。')
 assert.deepEqual([a.start,a.end,b.start,b.end],['09:00','11:00','14:00','19:00'])
 const lines=parse('我明天早上九点开始开发IR到中午十一点下午两点开始开发游戏到七点')
 assert.equal(lines.length,2)
 assert.equal(lines[1].end,'19:00')
})
test('relative timers and English tasks do not become ranges',()=>{
 const [a]=parse('半小时后提醒我喝水')
 assert.equal(a.title,'喝水');assert.equal(a.start,'22:11');assert.equal(a.lead,0)
 const [b]=parse('Remind me to stretch in 20 minutes')
 assert.equal(b.title,'stretch');assert.equal(b.start,'22:01')
})
test('space around period marker, next month, and English 24 hour input',()=>{
 const [e]=parse('明天 下午2点开会到下午3点')
 assert.equal(e.start,'14:00');assert.equal(e.end,'15:00')
 assert.equal(parse('Tomorrow at 14:00 work until 19:00')[0].title,'work')
})
