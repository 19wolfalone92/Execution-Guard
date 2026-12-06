"""CI-only offline archive verifier. Never imports or executes the package."""
import base64, hashlib, json, pathlib, sys, tarfile
EXPECTED={
'LICENSE':'1da5b96a11ac2c83160e3085188f04eba7e3dd7d',
'README.md':'e73f6d178a0ecb5e7227d75eb38418e657bb17c9',
'browser.js':'ca4f628ac17c80e5b1d40910d1b18c605490deda',
'index.js':'3fdb7b21030c13e27777d6349ab09ed2d9910c01',
'lib/buffer-util.js':'203759db0064f80efbb5958c8b5dce49e3fd4273',
'lib/constants.js':'69b2fe3c43f5fb4323b7540ea1a4f1d3ddfc2d5c',
'lib/event-target.js':'fea4cbc52c3299d0bd5fea32245360594812b5a5',
'lib/extension.js':'3d7895c1b0608d4bef7073a6acea9be39a4f8b74',
'lib/limiter.js':'3fd35784ea9ea59cff8c112b6556a89cde7f7b6f',
'lib/permessage-deflate.js':'c51d8f5e3f6b092ff1599b1cae79bd4e951c930e',
'lib/receiver.js':'3723ded71374c751da255acd28d5eb7edc5081cb',
'lib/sender.js':'9dedc9391c457f687a251866f612c7c0cceba470',
'lib/stream.js':'4c58c911bc3da49c9b2610da77ff61b71f111810',
'lib/subprotocol.js':'d4381e8864fd055e81dd75eeb4b852d9da864673',
'lib/validation.js':'4a2e68d5127279431a74b6961e8d35161d3276e2',
'lib/websocket-server.js':'51b4376885ba9623e00804049f76f9b4349e9982',
'lib/websocket.js':'4369c0fd0108ccbaddad64133f8da514f91227ee',
'package.json':'722adcab4bc1bfc8d06a1590da7776a0cf92911a',
'wrapper.mjs':'a8ffabbb0e7de8c578eeb056907b58ea31cc3b22'}
SRI='sha512-wCkmX8QMOrKjgO8HW2WyDbTSGeqkocxgDzS9iR79rEAexty6/2qzilx3Ag8Tqf9ykop3irLKle0MtVn5qjVnoQ=='
UPSTREAM='d3872194f8f82e30732e6fbd89ea8cd4014b3474'
def verify(path, metadata):
    p=pathlib.Path(path); assert p.stat().st_size<1_000_000
    b=p.read_bytes(); actual='sha512-'+base64.b64encode(hashlib.sha512(b).digest()).decode(); assert actual==SRI
    d=json.loads(pathlib.Path(metadata).read_text()); assert d['integrity']==SRI and d['tarball']=='https://registry.npmjs.org/ws/-/ws-8.23.0.tgz'
    found={}
    with tarfile.open(p,'r:gz') as f:
        for entry in f:
            assert entry.isfile() and entry.name.startswith('package/') and entry.size<=100_000
            name=entry.name[len('package/'):]; assert name in EXPECTED and name not in found, name
            content=f.extractfile(entry).read(); h=hashlib.sha1(b'blob '+str(len(content)).encode()+b'\0'+content).hexdigest(); assert h==EXPECTED[name],name; found[name]=h
    assert found==EXPECTED
    print(json.dumps({'status':'PASS','package':'ws@8.23.0','upstream':UPSTREAM,'integrity':SRI,'files':len(found),'sha256':hashlib.sha256(b).hexdigest()}))
if __name__=='__main__': verify(sys.argv[1],sys.argv[2])
