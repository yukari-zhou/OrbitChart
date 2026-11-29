from pathlib import Path
import json,zipfile,os
W=Path(__file__).resolve().parent; R=W.parent/'outputs/OrbitChart'
out=R.parent/'OrbitChart-Windows-x64.zip'
temp=W/'OrbitChart-1.1.zip'
with zipfile.ZipFile(temp,'w',allowZip64=True,compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
    for p in sorted(R.rglob('*')):
        if p.is_file():
            assert p.suffix not in ('.tmp','.part','.pyc') and '__pycache__' not in p.parts
            media=p.parent==R/'library/audio'
            z.write(p,p.relative_to(R.parent).as_posix(),compress_type=zipfile.ZIP_STORED if media else zipfile.ZIP_DEFLATED)
print('stored',temp.stat().st_size,flush=True)
with zipfile.ZipFile(temp) as z:
    assert z.testzip() is None
    songs=json.loads(z.read('OrbitChart/library/catalog.json'))
    verified={i.filename:i for i in z.infolist()}
    assert len([n for n in verified if n.startswith('OrbitChart/library/audio/')])==len(songs)==1797
    assert sum(len(s['diffs']) for s in songs)==1975
    for s in songs:
        for key in ('file','audio'):assert 'OrbitChart/library/'+s[key] in verified
    assert z.read('OrbitChart/OrbitChart.exe')==(R/'OrbitChart.exe').read_bytes()
os.replace(temp,out)
print('verified',out.name,out.stat().st_size,flush=True)

