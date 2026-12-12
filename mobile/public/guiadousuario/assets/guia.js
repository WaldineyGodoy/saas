// destaca no índice o capítulo que está na tela
(function(){
  var links = Array.prototype.slice.call(document.querySelectorAll('.toc a'));
  if(!('IntersectionObserver' in window) || !links.length) return;
  var map = {};
  links.forEach(function(a){ map[a.getAttribute('href').slice(1)] = a; });
  var io = new IntersectionObserver(function(entries){
    entries.forEach(function(e){
      if(!e.isIntersecting) return;
      links.forEach(function(a){ a.removeAttribute('aria-current'); });
      var a = map[e.target.id];
      if(a){
        a.setAttribute('aria-current','true');
        // rola só a faixa do índice (nunca a página), para o capítulo ativo ficar visível no celular
        var ol = a.closest('ol'), li = a.parentNode;
        if(ol && ol.scrollWidth > ol.clientWidth) ol.scrollTo({ left: li.offsetLeft - 16, behavior: 'smooth' });
      }
    });
  }, { rootMargin: '-45% 0px -50% 0px' });
  Object.keys(map).forEach(function(id){ var s = document.getElementById(id); if(s) io.observe(s); });
})();
