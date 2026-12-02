/**
 * Traducción de `KeyboardEvent.code` a los nombres de tecla de cada backend.
 *  - nut: nombre del miembro del enum `Key` de @nut-tree-fork/nut-js.
 *  - robot: nombre de tecla de robotjs (`null` = no soportada por robotjs).
 * Las teclas que no figuran aquí se ignoran sin error.
 */
export interface KeyMapping {
  nut: string
  robot: string | null
}

const map = new Map<string, KeyMapping>()

function add(code: string, nut: string, robot: string | null): void {
  map.set(code, { nut, robot })
}

// Letras
for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
  add(`Key${letter}`, letter, letter.toLowerCase())
}

// Fila de números
for (let n = 0; n <= 9; n++) {
  add(`Digit${n}`, `Num${n}`, String(n))
}

// Teclas de función
for (let n = 1; n <= 24; n++) {
  add(`F${n}`, `F${n}`, n <= 12 ? `f${n}` : null)
}

// Teclado numérico
for (let n = 0; n <= 9; n++) {
  add(`Numpad${n}`, `NumPad${n}`, `numpad_${n}`)
}
add('NumpadAdd', 'Add', null)
add('NumpadSubtract', 'Subtract', null)
add('NumpadMultiply', 'Multiply', null)
add('NumpadDivide', 'Divide', null)
add('NumpadDecimal', 'Decimal', null)
add('NumpadEnter', 'Enter', 'enter')
add('NumLock', 'NumLock', null)

// Edición y navegación
add('Enter', 'Enter', 'enter')
add('Escape', 'Escape', 'escape')
add('Backspace', 'Backspace', 'backspace')
add('Tab', 'Tab', 'tab')
add('Space', 'Space', 'space')
add('Insert', 'Insert', 'insert')
add('Delete', 'Delete', 'delete')
add('Home', 'Home', 'home')
add('End', 'End', 'end')
add('PageUp', 'PageUp', 'pageup')
add('PageDown', 'PageDown', 'pagedown')
add('ArrowUp', 'Up', 'up')
add('ArrowDown', 'Down', 'down')
add('ArrowLeft', 'Left', 'left')
add('ArrowRight', 'Right', 'right')
add('CapsLock', 'CapsLock', null)
add('ScrollLock', 'ScrollLock', null)
add('Pause', 'Pause', null)
add('PrintScreen', 'Print', 'printscreen')
add('ContextMenu', 'Menu', null)

// Modificadores
add('ShiftLeft', 'LeftShift', 'shift')
add('ShiftRight', 'RightShift', 'shift')
add('ControlLeft', 'LeftControl', 'control')
add('ControlRight', 'RightControl', 'control')
add('AltLeft', 'LeftAlt', 'alt')
add('AltRight', 'RightAlt', 'alt')
add('MetaLeft', 'LeftSuper', 'command')
add('MetaRight', 'RightSuper', 'command')

// Puntuación (posición física US; el carácter real depende del layout del host)
add('Minus', 'Minus', '-')
add('Equal', 'Equal', '=')
add('BracketLeft', 'LeftBracket', '[')
add('BracketRight', 'RightBracket', ']')
add('Backslash', 'Backslash', '\\')
add('Semicolon', 'Semicolon', ';')
add('Quote', 'Quote', "'")
add('Backquote', 'Grave', '`')
add('Comma', 'Comma', ',')
add('Period', 'Period', '.')
add('Slash', 'Slash', '/')

export function lookupKey(code: string): KeyMapping | undefined {
  return map.get(code)
}
