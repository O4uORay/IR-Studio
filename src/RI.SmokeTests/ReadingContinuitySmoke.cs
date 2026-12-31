using System.Text.Json;
using RI.DesktopHost;
internal sealed partial class PhotoWallSmoke
{
    // The fixture never opens an OS file chooser. The actual input handler
    // receives a synthetic UTF-8 File, then the normal shelf form saves it.
    private async Task VerifyReadingContinuity(MainWindow host)
    {
        if(!App.TestRunUsesIsolatedData)throw new InvalidOperationException("Book test needs isolated storage");
        await CareViewport(host,1440,900);
        await Js("document.querySelector('[data-bookshelf]').click()");
        await Until(Has("[data-book-id=ir-official-manual-book]"),"shelf ready");
        await Js("""
            (()=>{
                const novel=Array.from({length:90},(_,n)=>'# Chapter '+(n+1)+'\n'+
                  Array.from({length:18},(_,i)=>'第'+(i+1)+'段。'+'夜行列车驶过湖边，窗边的小猫在看远方的灯塔。'.repeat(3)).join('\n')).join('\n')
                const dt=new DataTransfer()
                dt.items.add(new File([novel],'Night train through the quiet mountains · 湖边的最后一班车.md',{type:'text/markdown'}))
                const input=document.querySelector('.bk-shelf input[type=file][accept*=".txt"]')
                input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))
                window.irReading={chars:novel.length,
                  begin(){this.t=performance.now();this.frames=[];let prev=this.t
                    const sample=()=>{const now=performance.now();this.frames.push(now-prev);prev=now;this.raf=requestAnimationFrame(sample)}
                    this.raf=requestAnimationFrame(sample)
                  },
                  capture(){cancelAnimationFrame(this.raf);const e=document.querySelector('.bk-scroll')
                    return {chars:this.chars,first:this.frames[0],max:Math.max(...this.frames),over50:this.frames.filter(f=>f>50).length,
                      entries:document.querySelectorAll('[data-toc-jump]').length,nodes:document.querySelectorAll('*').length,
                      page:document.querySelector('.bk-number')?.textContent,scroll:e?.scrollTop,height:e?.scrollHeight,
                      open:!!document.querySelector('.bk-page'),folds:document.querySelectorAll('.bk-board,.bk-fold,.bk-sheet').length}
                  }}
            })()
            """);
        await Until(Has(".bk-dialog button[type=submit]"),"local text recognized");
        await Js("document.querySelector('.bk-dialog').requestSubmit()");
        const string book="[data-book-id][aria-label='Night train through the quiet mountains · 湖边的最后一班车']";
        await Until(Has(book),"new book on shelf");
        await Task.Delay(450);
        var pid=System.Diagnostics.Process.GetCurrentProcess();
        async Task Sample(string stage)
        {
            await Task.Delay(300);
            pid.Refresh();
            var value=await Js("irReading.capture()");
            Log("reader-"+stage,new {value,hostMiB=pid.PrivateMemorySize64/1048576.0});
        }
        async Task Open()
        {
            await Js("irReading.begin();document.querySelector("+JsonSerializer.Serialize(book)+").click()");
            await Until(Has(".bk-page:not([data-transition]) [data-toc-jump]"),"novel opened",20000);
        }
        await Open();
        if((await Js("!!document.querySelector('[data-toc-read]')")).GetBoolean())
            await Js("document.querySelector('[data-toc-read]').click()");
        await Until(Has(".bk-number"),"page numbers");
        await Sample("novel");
        await CareViewport(host,980,700);
        await Until(Has(".bk-spread[data-compact] nav[hidden]"),"compact novel");
        var title=await Js("""
            (()=>{const h=document.querySelector('.bk-reader-tools'),b=h.querySelector('.bk-title'),label=b.querySelector('span')
                return b.title.length>=30 && b.title===label.textContent && label.scrollWidth>label.clientWidth &&
                    getComputedStyle(label).textOverflow==='ellipsis' && h.scrollWidth<=h.clientWidth+1})()
            """);
        Check(title.GetBoolean(),"long title preserved, ellipsis without toolbar overflow");
        await Shot("long-title");
        await ClickControl("[data-book-index]");
        await Until(Has(".bk-index-scrim"),"long-book index shown");
        await Pointer("mouseMoved",900,480);
        await Click(900,480);
        await Until("!"+Has(".bk-index-scrim"),"index closes outside");
        await CareViewport(host,1440,900);
        await Until(Has(".bk-spread:not([data-compact])>nav:not([hidden])"),"restore wide index");

        Check((await Js("document.querySelectorAll('[data-toc-jump]').length===90")).GetBoolean(),"ninety chapters");
        await Js("document.querySelector('[data-reading-options]').click()");
        await Until(Has(".bk-options"),"reader settings");
        await Js("irReading.begin();document.querySelectorAll('.bk-options>div:first-child button')[2].click()");
        await Until(Has(".bk-writing"),"continuous mode");
        await Sample("switch");
        await Js("document.querySelector('[data-reading-options]').click()");
        await Js("document.querySelectorAll('[data-toc-jump]')[65].click()");
        await Task.Delay(400);
        await Until("document.querySelector('.bk-scroll').scrollTop>1000","chapter jump");
        await Shot("novel");
        for(int i=0;i<4;i++)
        {
            await Js("irReading.begin();document.querySelector('.bk-page>header button:first-child').click()");
            await Until("!document.querySelector('.bk-page')","closed");
            await Sample("close-"+i);
            Check((await Js("!document.querySelector('.bk-board,.bk-toc-page,.bk-fold,.bk-scroll,.bk-sheet')")).GetBoolean(),"no reader remnants "+i);
            await Open();
            await Sample("resume-"+i);
            Check((await Js("document.querySelector('.bk-writing .bk-scroll')?.scrollTop>1000 && document.querySelector('[data-toc-jump][aria-current]')?.textContent.includes('66')")).GetBoolean(),"restored selected chapter "+i);
        }
        await Js("document.querySelector('.bk-page>header button:first-child').click()");
        await Until("!document.querySelector('.bk-page')","shelf restored");
        await Js("delete window.irReading");
    }
}
