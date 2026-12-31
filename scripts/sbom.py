"""Create a local SPDX 2.3 development SBOM from lockfile and installed Python env."""
import importlib.metadata
import json
import pathlib
import sys
import uuid
from datetime import datetime,timezone

root=pathlib.Path(__file__).resolve().parents[1]
lock=json.loads((root/'package-lock.json').read_text())
packages=[]
for path,item in lock['packages'].items():
    if not path.startswith('node_modules/') or not item.get('version'):continue
    packages.append({'name':path[len('node_modules/'):], 'version':item['version'], 'license':item.get('license','NOASSERTION'), 'ecosystem':'npm'})
for distribution in importlib.metadata.distributions():
    name=distribution.metadata.get('Name','')
    if name.lower() in {'kayg-kotte','cryptography','cffi','pycparser','qrcode'}:
        packages.append({'name':name,'version':distribution.version,'license':distribution.metadata.get('License-Expression') or distribution.metadata.get('License') or 'NOASSERTION','ecosystem':'PyPI'})
packages.sort(key=lambda p:(p['ecosystem'],p['name'].lower(),p['version']))
spdx=[]
for index,p in enumerate(packages,1):
    spdx.append({'SPDXID':f'SPDXRef-Package-{index}','name':p['name'],'versionInfo':p['version'],
                 'downloadLocation':'NOASSERTION','filesAnalyzed':False,'licenseDeclared':p['license'],
                 'externalRefs':[{'referenceCategory':'PACKAGE-MANAGER','referenceType':'purl',
                                  'referenceLocator':f"pkg:{'npm' if p['ecosystem']=='npm' else 'pypi'}/{p['name']}@{p['version']}"}]})
sbom={'spdxVersion':'SPDX-2.3','dataLicense':'CC0-1.0','SPDXID':'SPDXRef-DOCUMENT','name':'kayg-kotte-development-dependencies',
      'documentNamespace':'urn:uuid:'+str(uuid.uuid4()),
      'creationInfo':{'creators':['Tool: scripts/sbom.py'],'created':datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')},
      'packages':spdx,'relationships':[{'spdxElementId':'SPDXRef-DOCUMENT','relatedSpdxElement':p['SPDXID'],'relationshipType':'DESCRIBES'} for p in spdx]}
output=pathlib.Path(sys.argv[1]);output.write_text(json.dumps(sbom,indent=2)+'\n')
print(len(packages),'packages;',sum(p['license']=='NOASSERTION' for p in packages),'unknown licenses')
