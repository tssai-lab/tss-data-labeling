"""Read-only source locations. Coordinates are UTF-16, like the browser and result codec."""
import difflib
import json
import re
from pathlib import Path


def utf16(text):
    return len(text.encode('utf-16-le')) // 2


def escape(key):
    return str(key).replace('~', '~0').replace('/', '~1')


class Locations:
    def __init__(self, raw):
        self.raw = raw
        self.units = [0]
        for char in raw:
            self.units.append(self.units[-1] + utf16(char))
        self.fields = []

    def add(self, path, value, start, end, pieces=None):
        item = {'path': path, 'rawStart': self.units[start], 'rawEnd': self.units[end], 'segments': []}
        if isinstance(value, str):
            value_units = [0]
            for char in value:
                value_units.append(value_units[-1] + utf16(char))
            if pieces is None:
                pieces = []
                original = self.raw[start:end]
                # Preserve exact text; only whitespace folding may map a replacement.
                for kind, a, b, c, d in difflib.SequenceMatcher(None, value, original, autojunk=False).get_opcodes():
                    if kind == 'equal':
                        pieces.append((a, b, start + c, start + d))
                    elif kind == 'replace' and value[a:b].isspace() and original[c:d].isspace():
                        pieces.append((a, b, start + c, start + d))
            for a, b, c, d in pieces:
                segment = {'valueStart': value_units[a], 'valueEnd': value_units[b],
                           'rawStart': self.units[c], 'rawEnd': self.units[d]}
                previous = item['segments'][-1] if item['segments'] else None
                straight = segment['rawEnd'] - segment['rawStart'] == segment['valueEnd'] - segment['valueStart']
                if previous and straight and previous['rawEnd'] - previous['rawStart'] == previous['valueEnd'] - previous['valueStart'] and previous['rawEnd'] == segment['rawStart'] and previous['valueEnd'] == segment['valueStart']:
                    previous['rawEnd'], previous['valueEnd'] = segment['rawEnd'], segment['valueEnd']
                else:
                    item['segments'].append(segment)
        self.fields.append(item)


def json_locations(raw):
    locations = Locations(raw)
    decoder = json.JSONDecoder()

    def space(index):
        while index < len(raw) and raw[index].isspace():
            index += 1
        return index

    def value(index, path):
        index = space(index)
        start = index
        if raw[index] in '{[':
            is_object = raw[index] == '{'
            close = '}' if is_object else ']'
            index = space(index + 1)
            ordinal = 0
            while raw[index] != close:
                if is_object:
                    key, index = decoder.raw_decode(raw, index)
                    index = space(index)
                    if raw[index] != ':':
                        raise ValueError('JSON 冒号无效')
                    index += 1
                else:
                    key = ordinal
                index = space(value(index, path + '/' + escape(key)))
                ordinal += 1
                if raw[index] == ',':
                    index = space(index + 1)
                else:
                    break
            end = index + 1
            locations.add(path, None, start, end)
            return end
        parsed, end = decoder.raw_decode(raw, index)
        pieces = None
        if isinstance(parsed, str):
            pieces, offset, cursor = [], 0, index + 1
            while cursor < end - 1:
                stop = cursor + 1
                if raw[cursor] == '\\':
                    stop = cursor + (6 if raw[cursor + 1] == 'u' else 2)
                    if raw[cursor + 1] == 'u' and 0xD800 <= int(raw[cursor + 2:stop], 16) <= 0xDBFF and raw[stop:stop + 2] == '\\u':
                        stop += 6
                    decoded = json.loads('"' + raw[cursor:stop] + '"')
                else:
                    decoded = raw[cursor:stop]
                pieces.append((offset, offset + len(decoded), cursor, stop))
                offset += len(decoded)
                cursor = stop
        locations.add(path, parsed, start, end, pieces)
        return end

    value(0, '')
    return locations


def yaml_locations(raw):
    import yaml
    locations = Locations(raw)
    root = yaml.compose(raw, Loader=yaml.SafeLoader)

    def walk(node, path):
        if node is None:
            return
        start, end = node.start_mark.index, node.end_mark.index
        if isinstance(node, yaml.MappingNode):
            for key, child in node.value:
                walk(child, path + '/' + escape(key.value))
            locations.add(path, None, start, end)
        elif isinstance(node, yaml.SequenceNode):
            for index, child in enumerate(node.value):
                walk(child, path + '/' + str(index))
            locations.add(path, None, start, end)
        else:
            text = node.value
            pieces = None
            if node.style in ('"', "'"):
                pieces, offset, cursor = [], 0, start + 1
                while cursor < end - 1:
                    stop, decoded = cursor + 1, raw[cursor]
                    if node.style == "'" and raw[cursor:cursor + 2] == "''":
                        stop, decoded = cursor + 2, "'"
                    elif node.style == '"' and raw[cursor] == '\\':
                        code = raw[cursor + 1]
                        if code in yaml.SafeLoader.ESCAPE_CODES:
                            stop = cursor + 2 + yaml.SafeLoader.ESCAPE_CODES[code]
                            decoded = chr(int(raw[cursor + 2:stop], 16))
                        elif code in yaml.SafeLoader.ESCAPE_REPLACEMENTS:
                            stop, decoded = cursor + 2, yaml.SafeLoader.ESCAPE_REPLACEMENTS[code]
                        else:
                            pieces = None
                            break
                    if decoded != text[offset:offset + len(decoded)]:
                        pieces = None
                        break
                    pieces.append((offset, offset + len(decoded), cursor, stop))
                    offset += len(decoded)
                    cursor = stop
            if node.style in ('|', '>'):
                start = raw.find('\n', start, end) + 1
            locations.add(path, text if node.tag == 'tag:yaml.org,2002:str' else None, start, end, pieces)

    walk(root, '')
    return locations


def xml_locations(raw):
    from xml.parsers import expat
    locations = Locations(raw)
    encoded = raw.encode('utf-8')
    parser = expat.ParserCreate()
    stack = []
    last_child = None
    previous_byte, previous_char = 0, 0

    def position():
        nonlocal previous_byte, previous_char
        current = parser.CurrentByteIndex
        previous_char += len(encoded[previous_byte:current].decode('utf-8'))
        previous_byte = current
        return previous_char

    def start(tag, attrs):
        nonlocal last_child
        index = position()
        path = '' if not stack else stack[-1]['path'] + '/children/' + str(stack[-1]['children'])
        if stack:
            stack[-1]['children'] += 1
        namespaces = dict(stack[-1]['namespaces']) if stack else {}
        for key, value in attrs.items():
            if key == 'xmlns':
                namespaces[''] = value
            elif key.startswith('xmlns:'):
                namespaces[key[6:]] = value
        def expanded(name, default=False):
            prefix, local = name.split(':', 1) if ':' in name else ('', name)
            uri = namespaces.get(prefix) if prefix or default else None
            return '{' + uri + '}' + local if uri else name
        stack.append({'path': path, 'children': 0, 'start': index, 'text': '', 'pieces': [], 'namespaces': namespaces})
        stop = index + 1
        quote = None
        while stop < len(raw):
            char = raw[stop]
            if quote:
                if char == quote:
                    quote = None
            elif char in "\"'":
                quote = char
            elif char == '>':
                break
            stop += 1
        token = raw[index:stop + 1]
        stack[-1]['selfEnd'] = stop + 1 if token.rstrip().endswith('/>') else None
        tag_start, tag_end = index + 1, index + 1 + len(tag)
        tag_value = expanded(tag, True)
        local_start = len(tag_value) - len(tag.split(':')[-1])
        raw_local_start = tag_start + (tag.index(':') + 1 if ':' in tag else 0)
        locations.add(path + '/tag', tag_value, tag_start, tag_end,
                      [(local_start, len(tag_value), raw_local_start, tag_end)])
        for match in re.finditer(r'''([^\s=<>/]+)\s*=\s*(["'])(.*?)\2''', token, re.S):
            name = match.group(1)
            if name.startswith('xmlns'):
                continue
            decoded = attrs.get(name)
            if decoded is None:
                continue
            begin = index + match.start(3)
            pieces = xml_text_pieces(raw, begin, index + match.end(3))
            locations.add(path + '/attributes/' + escape(expanded(name)), decoded, begin, index + match.end(3), pieces)
        last_child = None

    def chars(text):
        nonlocal last_child
        if not stack:
            return
        item = last_child if last_child is not None else stack[-1]
        start = position()
        if raw.startswith('&', start):
            end = raw.index(';', start) + 1
        else:
            end = start + (2 if text == '\n' and raw[start:start + 2] == '\r\n' else len(text))
        offset = len(item['text'])
        item['pieces'].append((offset, offset + len(text), start, end))
        item['text'] += text

    def flush(item, suffix):
        if item['pieces']:
            locations.add(item['path'] + suffix, item['text'], item['pieces'][0][2], item['pieces'][-1][3], item['pieces'])
        item['text'], item['pieces'] = '', []

    def end(tag):
        nonlocal last_child
        if last_child is not None:
            flush(last_child, '/tail')
        item = stack.pop()
        flush(item, '/text')
        stop = item['selfEnd'] or min(len(raw), position() + len(tag) + 3)
        locations.add(item['path'], None, item['start'], stop)
        last_child = {'path': item['path'], 'text': '', 'pieces': []} if stack else None

    def before_start(tag, attrs):
        nonlocal last_child
        if last_child is not None:
            flush(last_child, '/tail')
        if stack:
            flush(stack[-1], '/text')
        start(tag, attrs)

    def forbidden(*args):
        raise ValueError('XML 不允许 DTD 或外部实体')

    parser.StartElementHandler = before_start
    parser.EndElementHandler = end
    parser.CharacterDataHandler = chars
    parser.StartDoctypeDeclHandler = forbidden
    parser.ExternalEntityRefHandler = forbidden
    parser.Parse(raw, True)
    return locations


def xml_text_pieces(raw, start, end):
    from html import unescape
    pieces, offset, cursor = [], 0, start
    while cursor < end:
        stop = raw.index(';', cursor) + 1 if raw[cursor] == '&' else cursor + 1
        decoded = unescape(raw[cursor:stop])
        pieces.append((offset, offset + len(decoded), cursor, stop))
        offset += len(decoded)
        cursor = stop
    return pieces


def source_view(file, name, row):
    from record_codec import parse_file, dumps
    suffix = Path(name).suffix.lower()
    # parse_file enforces the same safety and record identity rules as import.
    record = next((item for item in parse_file(file, name, False) if item.get('row') == row), None)
    if not record or 'error' in record:
        raise ValueError('原文记录不存在')
    raw = record.get('raw', dumps(record['record']))
    text = file.read_text(encoding='utf-8-sig')
    if suffix == '.json':
        parsed = json.loads(text)
        if isinstance(parsed, list):
            decoder = json.JSONDecoder()
            cursor = text.index('[') + 1
            for index in range(1, row + 1):
                while text[cursor].isspace() or text[cursor] == ',':
                    cursor += 1
                _, end = decoder.raw_decode(text, cursor)
                if index == row:
                    raw = text[cursor:end]
                cursor = end
    elif suffix in ('.yaml', '.yml'):
        import yaml
        docs = list(yaml.compose_all(text, Loader=yaml.SafeLoader))
        if len(docs) > 1:
            node = docs[row - 1]
            raw = text[node.start_mark.index:node.end_mark.index]
    locations = xml_locations(raw) if suffix == '.xml' else yaml_locations(raw) if suffix in ('.yaml', '.yml') else json_locations(raw)
    return {'raw': raw, 'format': suffix[1:], 'fields': locations.fields}
