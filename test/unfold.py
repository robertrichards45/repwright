"""For suites that check what's inside a section, not the folding itself (test/less_is_more_accept.py covers that): opens
every folded section as soon as it is drawn, the way a person who opened them would see the screen."""
UNFOLD = """(()=>{const open=()=>{for(const d of document.querySelectorAll('details.train-more:not([open]),details.phase-fold:not([open]),details.progress-more:not([open]),details.fuel-more:not([open]),details.body-more:not([open]),#bodyOptional:not([open]),#bodyMethods:not([open])'))d.open=true;
document.querySelector('.exc-fold[aria-expanded=false]')?.click();};new MutationObserver(open).observe(document,{childList:true,subtree:true});})()"""
