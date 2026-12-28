# Kør python3 _katalog/byg.py efter rettelser i katalog.js. Kræver Node.js.
from pathlib import Path
import os,json,re,html
root=Path(__file__).resolve().parents[1]
os.chdir(root)
s=Path('_katalog/skabelon.html').read_text()
meta={
'start':('DamperIT – APV, tidsregistrering og print-selv-escape-spil','Find programmer til APV og tidsregistrering hos DamperIT, eller vælg et dansk escape-spil, som du kan printe og spille derhjemme.'),
'erhverv':('APV og tidsregistrering til virksomheder','Se skærmbilleder fra APV og TidsReg, og kontakt Kim om en prøveperiode til din virksomhed.'),
'apps':('Apps til træning, kost og rejser','Følg udviklingen af UF, FitGotchi og Quick-guide til træning, kost og rejser.'),
'spil':('Spil online og escape rooms til print','Spil Chakra Tårne på pc, eller print et dansk escape room til en spilleaften med venner og familie.'),
'escape':('Print-selv-escape rooms på dansk fra 6, 10 og 15 år','Vælg mellem ni escape-spil til print. Se gåderne, vælg sværhedsgrad og find et spil til børn, teenagere eller voksne.'),
'apv':('Billig og enkel APV til små virksomheder','Enkel og overskuelig APV til små virksomheder. Udfyld spørgeskemaet, lav en handlingsplan, og se, hvem der følger op.'),
'tidsreg':('TidsReg – tidsregistrering for små virksomheder','Registrér arbejdstid på mobilen, ret timer og eksportér til Excel til lønkørsel. Se TidsReg til virksomheder med 2–50 ansatte.')}
domain='https://damperit.dk'
import subprocess
data=json.loads(subprocess.check_output(['node','_katalog/render.cjs']))
paths,products=data['paths'],data['P']
assert paths and paths["start"]=="/"
if __name__=="__main__":
 for item in products:
  if item['cat']=='escape':
   meta[item['id']]=(item['name']+' – escape room fra '+item['alder'].strip('+')+' år',item['line'].split('. ')[0]+'. '+item['more'][0]+'. Print selv for '+str(item.get('pris',49))+' kr.')
 for key,path in paths.items():
  title,desc=meta[key]
  if key!='start': title+=' | DamperIT'
  body=s.replace('<body>',f'<body data-page="{key}">')
  body=re.sub('<title>.*?</title>.*?<link rel="preconnect"',f'<title>{html.escape(title)}</title>\n<meta name="description" content="{html.escape(desc)}">\n<link rel="canonical" href="{domain+path}">\n<link rel="preconnect"',body,flags=re.S)
  d=data['pages'][key]
  body=body.replace('id="nav"></div>','id="nav">'+d['nav']+'</div>').replace('data-k></div>','data-k>'+d['kHtml']+'</div>').replace('id="view"></div>','id="view">'+d['view']+'</div>')
  body=re.sub('id="ttl">.*?</h1>', 'id="ttl">'+html.escape(d['title'])+'</h1>',body)
  body=re.sub('id="lead">.*?</p>', 'id="lead">'+html.escape(d['lead'])+'</p>',body)
  assert d['view'] or key=='start'
  if key in ('apv','tidsreg'):
   name='APV' if key=='apv' else 'TidsReg'
   prices=f'<div class="product-price"><strong>{name} · 200 kr. pr. måned</strong><span>APV og TidsReg samlet · 300 kr. pr. måned</span><small>Der opkræves ikke moms.</small>'
   prices+=(root/'_katalog'/f'{key}-bestil.html').read_text()+'</div>'
   body=body.replace('<div id="view">',prices+'\n  <div id="view">')
  extra=root/'_katalog'/f'{key}.html'
  if extra.exists():
   body=body.replace('</main>',extra.read_text()+'</main>')
  out=root/path.strip('/')/'index.html'
  out.parent.mkdir(parents=True,exist_ok=True)
  out.write_text(body)

# Opdater kun datoen ved indholdsmæssige ændringer.
lastmod={'/erhverv/':'2026-12-24','/erhverv/kom-i-gang/':'2026-12-24','/erhverv/apv/':'2026-12-24','/erhverv/tidsregistrering/':'2026-12-24','/erhverv/vilkaar/':'2026-12-26'}
pages=[*paths.values(),'/spil/chakra-taarne/','/erhverv/kom-i-gang/','/erhverv/vilkaar/']
def entry(path):
 date=f'<lastmod>{lastmod[path]}</lastmod>' if path in lastmod else ''
 return f'  <url><loc>{domain}{path}</loc>{date}</url>'
(root/'sitemap.xml').write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+'\n'.join(map(entry,pages))+'\n</urlset>\n')
