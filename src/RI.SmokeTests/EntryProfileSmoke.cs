using System.Text.Json;
internal sealed partial class PhotoWallSmoke
{
    // No navigation or profiling script injected before the measured first document.
    private async Task CaptureEntry()
    {
        await Until("performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd>0 && document.querySelector('.cs-gallery-card img[data-thumb-ready]')!=null","ready-to-measure");
        await Task.Delay(3600);
        var entry=await Js("""
            (()=>{
              const n=performance.getEntriesByType('navigation')[0]
              return {
                responseEnd:n.responseEnd,parseAndInline:n.domInteractive-n.responseEnd,domReady:n.domContentLoadedEventEnd,
                firstPaint:performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
                scripts:performance.getEntriesByType('resource').filter(x=>x.initiatorType==='script').length,
                pages:performance.getEntriesByType('navigation').length,
                modules:['ir:prism-module','ir:cut-module'].map(n=>performance.getEntriesByName(n).length),
                heavyEditors:document.querySelectorAll('.ir-image-editor,.ir-cut-studio,.prism-stage').length,
                cards:document.querySelectorAll('.cs-gallery-card').length,
                viewport:[innerWidth,innerHeight],heap:performance.memory?.usedJSHeapSize
              }
            })()
            """);
        var allocation=ActivityProcesses();
        Log("entry-cost",new {entry,processes=allocation,host=allocation.Where(x=>x.Kind=="Host").Sum(x=>x.PrivateBytes),
            web=allocation.Where(x=>x.Kind!="Host").Sum(x=>x.PrivateBytes),total=allocation.Sum(x=>x.PrivateBytes)});
        var eager = Environment.GetEnvironmentVariable("IR_EAGER_REFERENCE")=="1";
        Check(entry.GetProperty("modules").EnumerateArray().All(v=>v.GetInt32()==(eager?1:0)),
            eager?"control evaluates both studio modules":"no editor module evaluated at startup");
        Check(entry.GetProperty("heavyEditors").GetInt32()==0 && entry.GetProperty("cards").GetInt32()>0,"first view is gallery only");
    }
}
