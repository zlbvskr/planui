import { useEffect,useLayoutEffect,useRef,useState } from 'react'
import { createPortal } from 'react-dom'
import { DragController } from './controller'
import type { DragPhase,TimelinePort } from './controller'
import type { DragSource } from './geometry'
import type { Interval } from '../time/intervals'
import { beginUiActivity } from '../pwa/update-policy'
import './drag.css'

export function useTaskDrag(commit:(source:DragSource,interval:Interval)=>Promise<unknown>) {
  const port=useRef<TimelinePort|null>(null),layer=useRef<HTMLDivElement>(null),controller=useRef<DragController|null>(null)
  const commitRef=useRef(commit);commitRef.current=commit
  const [phase,setPhase]=useState<DragPhase>('idle'),[error,setError]=useState('')
  useEffect(()=>{
    if(phase!=='armed'&&phase!=='dragging') return
    return beginUiActivity('drag')
  },[phase])
  useLayoutEffect(()=>{
    const c=new DragController(layer.current!,{port:()=>port.current,commit:(s,i)=>commitRef.current(s,i),phase:setPhase,error:setError});controller.current=c
    return ()=>{c.destroy();controller.current=null}
  },[])
  return {port,phase,phaseName:phase,error,start:(e:PointerEvent,s:DragSource)=>{setError('');controller.current?.start(e,s)},cancel:()=>controller.current?.cancel(),
    overlay:createPortal(<div className="drag-layer" ref={layer} aria-hidden="true"/>,document.getElementById('root')??document.body)}
}
export type TaskDrag=ReturnType<typeof useTaskDrag>
