"""Run from repository root with Python Playwright and Chromium."""
from pathlib import Path
from playwright.sync_api import sync_playwright

source = Path("public/app.js").read_text(encoding="utf-8")
logic = source[source.index("function bindTabDrag("):source.index("function openTabsCustomizer(")]
with sync_playwright() as pw:
    browser = pw.chromium.launch(args=["--no-sandbox"])
    page = browser.new_page(has_touch=True)
    page.set_content('<style>body{margin:0}a{display:inline-block;width:80px;height:50px;touch-action:pan-y}</style><nav></nav>')
    page.add_script_tag(content="""
    let S={settings:{tabs:['train','fuel','history']}}, saves=0, fail=false;
    const chosenTabs=()=>S.settings.tabs.slice(), warnSave=()=>{};
    async function saveState(){if(fail)throw Error('offline');saves++}
    function render(){
      const nav=document.querySelector('nav');
      nav.innerHTML=['today',...chosenTabs(),'more'].map(k=>'<a draggable="false" href="#'+k+'">'+k+'</a>').join('');
      bindTabDrag(nav,false,saveDraggedTabs);
    }
    """ + logic + "render()")
    page.mouse.move(120,25)
    page.mouse.down()
    page.mouse.move(280,25,steps=10)
    page.mouse.up()
    assert page.evaluate("chosenTabs()") == ["fuel","history","train"]
    assert page.evaluate("saves===1 && !location.hash")
    session=page.context.new_cdp_session(page)
    def touch(event,x):
        session.send("Input.dispatchTouchEvent",dict(type=event,touchPoints=[] if event in ("touchEnd","touchCancel") else [dict(x=x,y=25)]))
    for end in ["touchCancel","touchEnd"]:
        touch("touchStart",280)
        page.wait_for_timeout(410)
        touch("touchMove",120)
        touch(end,120)
        page.wait_for_timeout(80)
        assert page.evaluate("saves") == (1 if end=="touchCancel" else 2)
    assert page.evaluate("chosenTabs()") == ["train","fuel","history"]
    page.evaluate("fail=true")
    page.mouse.move(120,25)
    page.mouse.down()
    page.mouse.move(280,25,steps=10)
    page.mouse.up()
    assert page.evaluate("chosenTabs()") == ["train","fuel","history"]
    page.mouse.click(200,25)
    assert page.evaluate("location.hash") == "#fuel"
    browser.close()
