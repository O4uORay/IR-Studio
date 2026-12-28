// Stereo downmix is performed by the AudioNode. The default endpoint receives
// only silence while the selected native output owns the decoded samples.
class VideoPcm extends AudioWorkletProcessor {
  constructor(){
    super()
    this.pcm=new Int16Array(2048)
    this.offset=0
  }
  process(inputs){
    const [left,right]=inputs[0]
    if(!left)return true
    for(let i=0;i<left.length;i++){
      this.pcm[this.offset++]=Math.max(-1,Math.min(1,left[i]))*32767
      this.pcm[this.offset++]=Math.max(-1,Math.min(1,(right||left)[i]))*32767
      if(this.offset===this.pcm.length){
        this.port.postMessage(this.pcm.buffer)
        this.offset=0
      }
    }
    return true
  }
}
registerProcessor('ir-video-pcm',VideoPcm)
