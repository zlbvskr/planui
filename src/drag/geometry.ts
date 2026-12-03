import { Temporal } from '@js-temporal/polyfill'
import { coordinateToTime, layoutTimed, lanesMinWidth } from '../time/timeline'
import type { DayLayout } from '../time/timeline'
import type { Interval } from '../time/intervals'
import { snapInstant } from '../time/planning'

export type DragSource = { taskId:string; title:string; minutes:number; placementId?:string; newPlacementId?:string; originalStart?:string; originalEnd?:string }
export function edgeSpeed(y:number,top:number,bottom:number,holdSeconds=0) {
  if(y<top || y>bottom || bottom<=top)return 0
  const band=Math.min(64,(bottom-top)/3)
  const accel=1+Math.min(1.2,Math.max(0,holdSeconds)*0.9)
  if(y<top+band){
    const proximity=1-(y-top)/band
    return -720*Math.pow(proximity,1.6)*accel
  }
  if(y>bottom-band){
    const proximity=1-(bottom-y)/band
    return 720*Math.pow(proximity,1.6)*accel
  }
  return 0
}
export function dropInterval(days:readonly DayLayout[],y:number,minutes:number,zone:string,grabMinutes=0) {
  const at=coordinateToTime(days,y,zone)
  if(!at)return null
  const startInstant=snapInstant(Temporal.Instant.from(at).subtract({nanoseconds:Math.round(grabMinutes*60e9)}).toString(),15,zone)
  return {startInstant,endInstant:Temporal.Instant.from(startInstant).add({nanoseconds:Math.round(minutes*60e9)}).toString(),timeZone:zone}
}
export function dropLayout(days:readonly DayLayout[],items:readonly (Interval&{id:string})[],interval:Interval,placementId='drag-preview') {
  const projected=days.map(day=>({day,items:layoutTimed([...items.filter(i=>i.id!==placementId),{id:placementId,...interval}],day.date,interval.timeZone)}))
  return {minWidth:Math.max(0,...projected.map(p=>lanesMinWidth(p.items.reduce((max,i)=>Math.max(max,i.lanes),0)))),
    fragments:projected.flatMap(({day,items})=>items.filter(i=>i.id===placementId).map(i=>({...i,top:day.top+day.headerHeight+i.top})))}
}
