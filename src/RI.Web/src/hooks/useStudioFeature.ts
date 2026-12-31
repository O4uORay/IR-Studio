import { useSyncExternalStore } from 'react'
import { invoke } from '../bridge'
import { createStudioOptions, type Feature } from '../utils/studioOptions.ts'

export const studioOptions=createStudioOptions((method,args)=>invoke(method,args))
export const useStudioFeature=(key:Feature)=>useSyncExternalStore(
  studioOptions.subscribe,()=>studioOptions.read()[key],()=>false
)
