const http = require('http');
const fs = require('fs');
const path = require('path');

const DEFAULT_DIST_DIR = path.resolve(__dirname, 'dist');
const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.gif': 'image/gif',
    '.wav': 'audio/wav',
    '.mp4': 'video/mp4',
    '.woff': 'application/font-woff',
    '.woff2': 'font/woff2',
    '.ttf': 'application/font-ttf',
    '.eot': 'application/vnd.ms-fontobject',
    '.otf': 'application/font-otf',
    '.svg': 'image/svg+xml',
};

const SECURITY_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
};

/**
 * Safely resolve a request URL to a file strictly inside distDir.
 * Returns null if the path traverses outside distDir, contains null bytes,
 * has malformed percent-encoding, or accesses dotfiles.
 */
function resolveSafeStaticPath(distDir, rawUrl) {
    if (typeof rawUrl !== 'string' || rawUrl.includes('\0')) {
        return null;
    }
    const rawPath = rawUrl.split(/[?#]/)[0];
    if (!rawPath.startsWith('/') || rawPath.startsWith('//')) {
        return null;
    }
    let pathname;
    try {
        pathname = decodeURIComponent(rawPath);
    } catch {
        return null;
    }
    if (pathname.includes('\0') || pathname.includes('\\')) {
        return null;
    }

    const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const segments = relativePath.split('/').filter(Boolean);
    if (segments.some((seg) => seg === '.' || seg === '..' || seg.startsWith('.'))) {
        return null;
    }

    const rootDir = path.resolve(distDir);
    const resolved = path.resolve(rootDir, relativePath);
    const rel = path.relative(rootDir, resolved);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
        return null;
    }
    return resolved;
}

function createStaticServer(distDir = DEFAULT_DIST_DIR) {
    return http.createServer((req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Method Not Allowed');
            return;
        }

        const filePath = resolveSafeStaticPath(distDir, req.url || '/');
        if (!filePath) {
            res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Forbidden');
            return;
        }

        const extname = String(path.extname(filePath)).toLowerCase();
        const contentType = MIME_TYPES[extname] || 'application/octet-stream';

        fs.readFile(filePath, (error, content) => {
            if (error) {
                if (error.code === 'ENOENT' || error.code === 'EISDIR') {
                    res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
                    res.end('404 - Not Found');
                } else {
                    res.writeHead(500, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
                    res.end('Internal Server Error');
                }
            } else {
                res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': contentType });
                res.end(req.method === 'HEAD' ? undefined : content);
            }
        });
    });
}

if (require.main === module) {
    const port = Number(process.env.PORT || 8080);
    const host = process.env.HOST || '127.0.0.1';
    const server = createStaticServer(DEFAULT_DIST_DIR);
    server.listen(port, host, () => {
        console.log(`Server running at http://${host}:${port}/`);
    });
}

module.exports = {
    resolveSafeStaticPath,
    createStaticServer,
    SECURITY_HEADERS,
};
