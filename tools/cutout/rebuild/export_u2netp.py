"""Build the IR Studio U²-NetP inference model offline from the original checkpoint.

Upstream weights and architecture by Xuebin Qin and coauthors, Apache-2.0.
https://github.com/xuebinqin/U-2-Net/tree/1948f813aa3be6da6162f8a408518c926f4f223f
This independent exporter builds a fixed-size FP32 inference graph, folds
batch normalization, and adds source and conversion metadata. It never
deserializes pickle objects, imports upstream scripts or reads another model.
Use --check to recompute and compare an already exported output without writing.
"""
import argparse
import json
import hashlib
import io
import math
from pathlib import Path
import pickletools
import struct

import numpy as np
import onnx
from onnx import helper as H, numpy_helper as N, TensorProto as TP

AUTHOR_SHA = 'E7567CDE013FB64813973CE6E1ECC25A80C05C3CA7ADBC5A54F3C3D90991B854'
AUTHOR_MD5 = 'e4f636406ca4e2af789941e7f139ee2e'
OUTPUT_SHA = '8ADC5371EEE513F4E40898A5FBE7FC5E7094E1466BD970A3AE77967A842D5193'


def check(test, msg):
    if not test:
        raise ValueError(msg)

def sha(data):
    return hashlib.sha256(data).hexdigest().upper()

def read_weights(src):
    check(src.stat().st_size == 4683258, 'wrong source length')
    data = src.read_bytes()
    check(sha(data) == AUTHOR_SHA, 'wrong source SHA-256')
    check(hashlib.md5(data, usedforsecurity=False).hexdigest() == AUTHOR_MD5, 'historical MD5 mismatch')
    f = io.BytesIO(data)
    # genops reads opcodes as data. No pickle.load, torch.load, globals lookup,
    # persistent loaders, reduce, object reconstruction, attribute setting or eval.
    def meta():
        return [(op.name, a) for op, a, pos in pickletools.genops(f)
                if op.name not in ('BINPUT','LONG_BINPUT')]
    magic, ver, arch, objects, serial = [meta() for _ in range(5)]
    check(magic[1][1] == 0x1950A86A20F9469CFC6C and ver[1][1] == 1001, 'wrong PyTorch format')
    check(('NEWTRUE',None) in arch and f.tell() == 130262, 'unexpected header')
    check({a for op,a in objects if op=='GLOBAL'} == {
        'collections OrderedDict', 'torch._utils _rebuild_tensor_v2','torch FloatStorage'
    }, 'unexpected class tag')
    records = {}
    for j,(op,arg) in enumerate(objects):
        if op != 'BINPERSID':
            continue
        name, rebuild, _, _, storage, dtype, key, device, numel, null, end = objects[j-11:j]
        check(name[0]=='BINUNICODE' and key[0]=='BINUNICODE' and key[1].isdigit(), 'bad name/id')
        check((rebuild,storage,dtype) in (
          (('GLOBAL','torch._utils _rebuild_tensor_v2'),('BINUNICODE','storage'),('GLOBAL','torch FloatStorage')),
          (('BINGET',3),('BINGET',4),('BINGET',5))), 'bad storage type')
        check(device == ('BINUNICODE','cuda:0') and null[0]=='NONE' and end[0]=='TUPLE','view storage')
        check(objects[j+1] == ('BININT1',0), 'nonzero offset')
        if objects[j+2][0]=='MARK':
            dims=tuple(a for code,a in objects[j+3:j+7])
            strides=tuple(a for code,a in objects[j+9:j+13])
            check(objects[j+7][0]=='TUPLE' and objects[j+8][0]=='MARK' and objects[j+13][0]=='TUPLE','bad rank')
        else:
            dims=(objects[j+2][1],)
            strides=(objects[j+4][1],)
            check(objects[j+3][0] == objects[j+5][0] == 'TUPLE1','bad vector')
        check(math.prod(dims) == numel[1] and all(0<x<=128 for x in dims), 'bad size')
        check(strides == tuple(math.prod(dims[k+1:]) for k in range(len(dims))), 'non-contiguous storage')
        check(key[1] not in records, 'shared storage')
        records[key[1]]=(name[1],dims)
    keys=[a for op,a in serial if op=='BINUNICODE']
    check(len(records)==len(keys)==686 and set(records)==set(keys),'incomplete index')
    weights={}
    for key in keys:
        name,shape=records[key]
        n=struct.unpack('<Q', f.read(8))[0]
        check(n==math.prod(shape) and name not in weights, 'payload mismatch')
        a=np.frombuffer(f.read(n*4), dtype='<f4').reshape(shape)
        check(np.isfinite(a).all(), 'nonfinite tensor')
        weights[name]=a
    check(f.read(1)==b'', 'trailing bytes')
    return {name:weights[name] for name,shape in records.values()}

def rebuild(t):
    nodes, params = [], []
    used=set()
    # Preserve numeric graph labels from the original inference layout.
    # Reserve six tensors + one BN counter slot per block, plus 14 side parameters.
    value_no=1 + 112*7 + 14
    fused_no=1966
    def op(kind,*args,out=None,**attrs):
        nonlocal value_no
        if out is None:
            out=str(value_no)
            value_no+=1
        nodes.append(H.make_node(kind,args,[out],name=f'{kind}_{len(nodes)}',**attrs))
        return out

    def tensor(name,a,sources):
        params.append(N.from_array(a,name=name))
        used.update(sources)
    side_keys=[f'side{i}' for i in range(1,7)]+['outconv']
    for k in side_keys:
        for end in ('.weight','.bias'):
            tensor(k+end,t[k+end],[k+end])

    def conv(x,weight,bias,k=3,d=1,out=None):
        return op('Conv',x,weight,bias,out=out,dilations=[d,d],group=1,kernel_shape=[k,k],
                  pads=[d*(k//2)]*4,strides=[1,1])

    def rebn(x,pre,d):
        nonlocal fused_no, value_no
        src=[pre+'.'+s for s in ('conv_s1.weight','conv_s1.bias','bn_s1.running_mean',
                                 'bn_s1.running_var','bn_s1.weight','bn_s1.bias')]
        w,b,m,v,g,beta=[t[k] for k in src]
        scale=g/np.sqrt(v+np.float32(1e-5))
        ow=w*scale[:,None,None,None]
        ob=(b-m)*scale+beta
        y,wn,bn=map(str,range(fused_no,fused_no+3))
        fused_no+=3
        value_no+=2
        tensor(wn,ow,[src[0],src[3],src[4]])
        tensor(bn,ob,src[1:])
        return op('Relu',conv(x,wn,bn,d=d,out=y))

    def constant(data,dt=np.int64):
        return op('Constant',value=N.from_array(np.array(data,dtype=dt)))

    def resize(x,like):
        hw=[op('Gather',op('Shape',like),constant(i),axis=0) for i in (2,3)]
        size=op('Concat',*[op('Unsqueeze',i,axes=[0]) for i in hw],axis=0)
        shape=op('Shape',x)
        axes,lo,hi=constant([0]),constant([0]),constant([2])
        nc=op('Slice',shape,lo,hi,axes)
        target=op('Concat',nc,op('Cast',size,to=TP.INT64),axis=0)
        return op('Resize',x,constant([],np.float32),constant([],np.float32),target,
                  coordinate_transformation_mode='pytorch_half_pixel',
                  cubic_coeff_a=-.75,mode='linear',nearest_mode='floor')

    def pool(x):
        return op('MaxPool',x,ceil_mode=1,kernel_shape=[2,2],pads=[0,0,0,0],strides=[2,2])

    def block(name,x,depth,flat):
        # Residual U block. The flat variant uses increasing dilation in place of pooling.
        pre=name+'.rebnconv'
        skip=rebn(x,pre+'in',1)
        x=skip
        inner=[]
        for j in range(1,depth):
            if j>1 and not flat:
                x=pool(x)
            x=rebn(x,pre+str(j),2**(j-1) if flat else 1)
            inner.append(x)
        x=rebn(x,pre+str(depth),2**(depth-1) if flat else 2)
        for j in reversed(range(1,depth)):
            if not flat and j<depth-1:
                x=resize(x,inner[j-1])
            x=op('Concat',x,inner[j-1],axis=1)
            x=rebn(x,pre+str(j)+'d',2**(j-1) if flat else 1)
        return op('Add',x,skip)

    image='input.1'
    x=image
    enc={}
    for i in range(1,7):
        if i>1:
            x=pool(x)
        x=block(f'stage{i}',x,max(4,8-i),i>=5)
        enc[i]=x
    feature={6:x}
    for i in range(5,0,-1):
        x=op('Concat',resize(x,enc[i]),enc[i],axis=1)
        x=block(f'stage{i}d',x,max(4,8-i),i>=5)
        feature[i]=x
    sides=[]
    for i in range(1,7):
        prefix=f'side{i}'
        y=conv(feature[i],prefix+'.weight',prefix+'.bias')
        sides.append(y if i==1 else resize(y,sides[0]))
    merged=conv(op('Concat',*sides,axis=1),'outconv.weight','outconv.bias',k=1)
    outputs=[]
    for i,n in enumerate([merged]+sides):
        key=op('Sigmoid',n)
        dims=[1,1,320,320] if i<2 else [f'Sigmoid{key}_dim_{q}' for q in range(4)]
        outputs.append(H.make_tensor_value_info(key,TP.FLOAT,dims))
    check(value_no==1966 and len(used)==len(t)==686, 'graph incomplete')
    check(len(params)==238,'parameter count')
    graph=H.make_graph(nodes,'U2NETP',
                       [H.make_tensor_value_info(image,TP.FLOAT,[1,3,320,320])],outputs,params)
    model=H.make_model(graph,ir_version=6,opset_imports=[onnx.OperatorSetIdProto(version=11)],
                       producer_name='IR Studio U2NETP conversion',producer_version='1.0')
    model.doc_string=('U^2-NetP by Xuebin Qin et al., upstream Apache-2.0. '
                    'Converted from the original checkpoint for IR Studio. '
                    'FP32 evaluation graph with folded batch normalization. No retraining.')
    H.set_model_props(model,{'source.sha256':AUTHOR_SHA,
        'source.url':'https://drive.google.com/file/d/1rbSTGKAE-MTxBYHd-51l2hMOQPT_7EPy/view',
        'architecture':'https://github.com/xuebinqin/U-2-Net/tree/1948f813aa3be6da6162f8a408518c926f4f223f'})
    onnx.checker.check_model(model,full_check=True)
    return model


def export(source, output, check_only):
    weights=read_weights(source)
    model=rebuild(weights)
    blob=model.SerializeToString(deterministic=True)
    check(len(blob)==4575318 and sha(blob)==OUTPUT_SHA, 'unexpected ONNX serialization')
    if not check_only:
        # Exclusive creation prevents replacing a previously approved input.
        with output.open('xb') as f:
            f.write(blob)
    check(output.stat().st_size==len(blob) and output.read_bytes()==blob,
          'output differs from the reconstruction')
    return {
        'mode': 'verified' if check_only else 'created_and_verified',
        'source_sha256': AUTHOR_SHA,
        'source_tensors': len(weights),
        'source_floats': sum(v.size for v in weights.values()),
        'onnx_ir': model.ir_version,
        'onnx_opset': model.opset_import[0].version,
        'onnx_nodes': len(model.graph.node),
        'onnx_outputs': len(model.graph.output),
        'onnx_tensors': len(model.graph.initializer),
        'onnx_floats': sum(math.prod(x.dims) for x in model.graph.initializer),
        'onnx_bytes': len(blob),
        'onnx_sha256': sha(blob),
        'numpy': np.__version__,
        'onnx': onnx.__version__
    }


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('author_pth',type=Path,help='Original compact u2netp.pth')
    parser.add_argument('output_onnx',type=Path,help='Path to a new ONNX file, or an existing file with --check')
    parser.add_argument('--check',action='store_true',help='Verify without creating any file')
    a=parser.parse_args()
    print(json.dumps(export(a.author_pth,a.output_onnx,a.check),indent=2))
