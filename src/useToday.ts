import { useEffect,useState } from 'react'
import { Temporal } from '@js-temporal/polyfill'

/** Refresh a long-open month at local midnight and after returning to the app. */
export function useToday(zone:string) {
  const [date,setDate]=useState(()=>Temporal.Now.plainDateISO(zone).toString())
  useEffect(()=>{
    const refresh=()=>setDate(Temporal.Now.plainDateISO(zone).toString())
    refresh();const timer=setInterval(refresh,30_000)
    document.addEventListener('visibilitychange',refresh)
    return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',refresh)}
  },[zone])
  return Temporal.PlainDate.from(date)
}
