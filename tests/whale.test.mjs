import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { stillFrame, syncNativeWhale } from '../src/client/whale.js'

const signature = [137,80,78,71,13,10,26,10]
function chunk(type, data = []) {
  const buffer = Buffer.alloc(12 + data.length)
  buffer.writeUInt32BE(data.length); buffer.write(type,4); buffer.set(data,8)
  return [...buffer]
}
const bytes = Uint8Array.from([...signature,...chunk('IHDR',new Array(13).fill(0)),...chunk('acTL',[0,0,0,2]),...chunk('fcTL',[1]),...chunk('IDAT',[4,5,6]),...chunk('fcTL',[2]),...chunk('fdAT',[7,8]),...chunk('IEND')])
const motion = `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`

test('静止图保留宿主 PNG 第一帧，去掉后续 APNG 帧及动画控制块', () => {
  const expected = [...signature,...chunk('IHDR',new Array(13).fill(0)),...chunk('IDAT',[4,5,6]),...chunk('IEND')]
  assert.deepEqual(stillFrame(bytes), expected)
  assert.equal(stillFrame(bytes.slice(0,-1)), null)
  assert.equal(stillFrame(Uint8Array.from([0,1,2])), null)
})

test('鲸鱼图形直接引用宿主样式中的动画，换宿主资源时同步且不写入宿主', () => {
  const dom = new JSDOM('<head></head><body><button></button></body>')
  const {document} = dom.window
  const badge = document.querySelector('button')
  const style = document.createElement('style')
  style.setAttribute('data-plugin-css','@deepseek-ai/dsh-client-ui-chat/ChatView.module.css')
  style.textContent = `.hostIcon{mask:url(${motion}) 50%/100% 100% no-repeat alpha}`
  document.head.append(style)
  syncNativeWhale(document,badge)
  assert.equal(badge.style.getPropertyValue('--dsh-fv-whale-motion'), `url("${motion}")`)
  const still = badge.style.getPropertyValue('--dsh-fv-whale-still')
  assert.match(still, /^url\("data:image\/svg\+xml,/)
  const svg = new dom.window.DOMParser().parseFromString(decodeURIComponent(still.slice('url("data:image/svg+xml,'.length, -2)), 'image/svg+xml')
  assert.equal(svg.querySelector('parsererror'), null)
  assert.equal(svg.documentElement.getAttribute('viewBox'), '0 0 16 16')
  assert.ok(svg.querySelector('path[d][stroke]'))
  assert.equal(style.textContent, `.hostIcon{mask:url(${motion}) 50%/100% 100% no-repeat alpha}`)
  style.remove(); syncNativeWhale(document,badge)
  assert.equal(badge.style.getPropertyValue('--dsh-fv-whale-motion'), `url("${motion}")`)
  dom.window.close()
})


test('没有挂载宿主运行组件时，也使用原生矢量静止图，不等待下一次运行', () => {
  const dom = new JSDOM('<body><button></button></body>')
  try {
    const { document } = dom.window, badge = document.querySelector('button')
    syncNativeWhale(document, badge)
    assert.match(badge.style.getPropertyValue('--dsh-fv-whale-still'), /^url\("data:image\/svg\+xml,/)
    assert.equal(badge.style.getPropertyValue('--dsh-fv-whale-motion'), '')
  } finally { dom.window.close() }
})

test('新版宿主使用外部动画资源 URL 时仍能读取鱼尾遮罩', () => {
  const dom = new JSDOM('<head></head><body><button></button></body>')
  try {
    const { document } = dom.window, badge = document.querySelector('button')
    const sheet = document.createElement('style')
    sheet.setAttribute('data-plugin-css', '@deepseek-ai/dsh-client-ui-chat/ChatView.module.css')
    document.head.append(sheet)
    const url = '/plugins/@deepseek-ai/dsh-client-ui-chat/assets/running-whale%402x-06738fa29b2f.png'
    for (const value of [url, `"${url}"`, `'${url}'`]) {
      sheet.textContent = `.hostIcon { mask: url(${value}) 50% / 100% 100% no-repeat alpha; }`
      syncNativeWhale(document, badge)
      assert.equal(badge.style.getPropertyValue('--dsh-fv-whale-motion'), `url("${url}")`)
    }
  } finally { dom.window.close() }
})
