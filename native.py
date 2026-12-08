"""Build an APK-compatible set of Android arm64 executables and libraries."""
import concurrent.futures
import gzip
import hashlib
import pathlib
import re
import shutil
import subprocess

ROOT = pathlib.Path(__file__).resolve().parent
CACHE = ROOT / 'build' / 'native'
OUT = ROOT / 'build' / 'apk-native' / 'lib' / 'arm64-v8a'
MIRROR = 'https://packages.termux.dev/apt/termux-main/'
INDEX = 'dists/stable/main/binary-aarch64/Packages.gz'
PACKAGES = ('nodejs-lts', 'ffmpeg', 'libwebp', 'ca-certificates', 'libcurl')
SYSTEM = {'libc.so', 'libm.so', 'libdl.so', 'liblog.so', 'libandroid.so', 'libmediandk.so',
          'libjnigraphics.so', 'libEGL.so', 'libGLESv2.so', 'libGLESv3.so', 'libOpenSLES.so',
          'libvulkan.so', 'libaaudio.so', 'libnativewindow.so'}


def run(*args):
    return subprocess.check_output(args, text=True)


def download(relative, target):
    if not target.exists():
        temporary = target.with_suffix('.part')
        subprocess.run(['curl', '-fLsS', '--retry', '2', '--max-time', '90',
                        MIRROR + relative, '-o', temporary], check=True)
        temporary.replace(target)


def unpack(package, metadata):
    filename = metadata[package]['Filename']
    deb = CACHE / pathlib.Path(filename).name
    download(filename, deb)
    if hashlib.file_digest(deb.open('rb'), 'sha256').hexdigest() != metadata[package]['SHA256']:
        raise ValueError(f'Unexpected checksum for {filename}')
    destination = CACHE / package
    if not destination.exists():
        subprocess.run(['dpkg-deb', '-x', deb, destination], check=True)
    return destination


def fields(binary, name):
    return re.findall(r'\(' + name + r'\).*?\[(.*?)\]', run('readelf', '-d', binary))


def apk_name(name):
    base, _, version = name.partition('.so')
    return f'{base}{version.replace(".", "_")}.so'


CACHE.mkdir(parents=True, exist_ok=True)
OUT.mkdir(parents=True, exist_ok=True)
download(INDEX, CACHE / 'Packages.gz')
metadata = {}
for paragraph in gzip.decompress((CACHE / 'Packages.gz').read_bytes()).decode().split('\n\n'):
    values = dict(line.split(': ', 1) for line in paragraph.splitlines() if ': ' in line and not line.startswith(' '))
    if 'Package' in values:
        metadata[values['Package']] = values
packages = set()
pending = list(PACKAGES)
while pending:
    package = pending.pop()
    if package in packages:
        continue
    packages.add(package)
    for dependency in metadata[package].get('Depends', '').split(','):
        candidates = [item.strip().split()[0] for item in dependency.split('|') if item.strip()]
        chosen = next((item for item in candidates if item in metadata), None)
        if chosen:
            pending.append(chosen)

with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
    trees = list(pool.map(lambda name: unpack(name, metadata), sorted(packages)))

prefix = pathlib.Path('data/data/com.termux/files/usr')
libraries = {}
executables = {}
assets = ROOT / 'build' / 'native-assets'
assets.mkdir(exist_ok=True)
licenses = assets / 'licenses'
licenses.mkdir(exist_ok=True)
for tree in trees:
    directory = tree / prefix
    for library in (directory / 'lib').glob('*.so*'):
        if library.is_file():
            libraries[library.name] = library.resolve()
    for name in ('node', 'ffmpeg', 'ffprobe', 'webpmux', 'dwebp'):
        executable = directory / 'bin' / name
        if executable.is_file():
            executables[f'libghost_{name}.so'] = executable
    for ca in [directory / 'etc/tls/cert.pem', directory / 'etc/tls/certs/ca-certificates.crt']:
        if ca.is_file():
            shutil.copyfile(ca, assets / 'ca.pem')
    copyright_file = directory / 'share/doc' / tree.name / 'copyright'
    if copyright_file.is_file():
        shutil.copyfile(copyright_file, licenses / (tree.name + '.txt'))

pending = list(executables.items())
staged = set()
while pending:
    name, source = pending.pop()
    if name in staged:
        continue
    staged.add(name)
    needed = fields(source, 'NEEDED')
    soname = fields(source, 'SONAME')
    arguments = ['patchelf', '--set-rpath', '$ORIGIN']
    if soname:
        arguments += ['--set-soname', name]
    for dependency in needed:
        if dependency in SYSTEM:
            continue
        if dependency not in libraries:
            raise RuntimeError(f'{source.name} needs missing {dependency}')
        packaged = apk_name(dependency)
        if packaged != dependency:
            arguments += ['--replace-needed', dependency, packaged]
        pending.append((packaged, libraries[dependency]))
    destination = OUT / name
    shutil.copyfile(source, destination)
    destination.chmod(0o755)
    subprocess.run([*arguments, destination], check=True)
for name in ('node', 'ffmpeg', 'ffprobe'):
    assert (OUT / f'libghost_{name}.so').exists(), name
assert (assets / 'ca.pem').exists()
print(f'{len(staged)} native binaries')
