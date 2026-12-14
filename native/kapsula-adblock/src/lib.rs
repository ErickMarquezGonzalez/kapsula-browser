//! Puente JNI entre Kapsula y adblock-rust (Brave, MPL 2.0).
//!
//! Un `Engine` vive en el heap y Kotlin guarda su puntero como `long`. El motor es `Send + Sync`
//! (sin la feature `single-thread`), así que puede consultarse desde los hilos de red de WebView.

use std::collections::HashSet;
use std::panic::{catch_unwind, AssertUnwindSafe};

use adblock::lists::{FilterSet, ParseOptions};
use adblock::request::Request;
use adblock::Engine;
use jni::objects::{JByteArray, JClass, JObject, JObjectArray, JString};
use jni::sys::{jint, jlong, jobjectArray, jstring, jbyteArray};
use jni::JNIEnv;

fn engine<'a>(handle: jlong) -> Option<&'a Engine> {
    if handle == 0 {
        None
    } else {
        // SAFETY: Kotlin solo pasa punteros creados por este módulo y no liberados.
        Some(unsafe { &*(handle as *const Engine) })
    }
}

fn read_string(env: &mut JNIEnv, s: &JString) -> Option<String> {
    if s.is_null() {
        return None;
    }
    env.get_string(s).ok().map(|v| v.into())
}

fn read_string_array(env: &mut JNIEnv, arr: &JObjectArray) -> Vec<String> {
    let mut out = Vec::new();
    if arr.is_null() {
        return out;
    }
    let len = env.get_array_length(arr).unwrap_or(0);
    for i in 0..len {
        if let Ok(obj) = env.get_object_array_element(arr, i) {
            let js = JString::from(obj);
            if let Some(s) = read_string(env, &js) {
                out.push(s);
            }
            let _ = env.delete_local_ref(js);
        }
    }
    out
}

fn new_string_array(env: &mut JNIEnv, items: &[String]) -> jobjectArray {
    let cls = match env.find_class("java/lang/String") {
        Ok(c) => c,
        Err(_) => return std::ptr::null_mut(),
    };
    let arr = match env.new_object_array(items.len() as i32, cls, JObject::null()) {
        Ok(a) => a,
        Err(_) => return std::ptr::null_mut(),
    };
    for (i, item) in items.iter().enumerate() {
        if let Ok(s) = env.new_string(item) {
            let _ = env.set_object_array_element(&arr, i as i32, &s);
            let _ = env.delete_local_ref(s);
        }
    }
    arr.into_raw()
}

/// Compila un motor a partir del texto de varias listas.
#[no_mangle]
pub extern "system" fn Java_dev_nerdx_kapsula_adblock_NativeEngine_nativeCreate(
    mut env: JNIEnv,
    _class: JClass,
    lists: JObjectArray,
) -> jlong {
    let texts = read_string_array(&mut env, &lists);
    let result = catch_unwind(AssertUnwindSafe(|| {
        let mut set = FilterSet::new(false);
        for text in texts {
            set.add_filter_list(text, ParseOptions::default());
        }
        Box::into_raw(Box::new(Engine::new_with_filter_set(set))) as jlong
    }));
    result.unwrap_or(0)
}

/// Carga un motor serializado. Devuelve 0 si los datos no son válidos.
#[no_mangle]
pub extern "system" fn Java_dev_nerdx_kapsula_adblock_NativeEngine_nativeDeserialize(
    env: JNIEnv,
    _class: JClass,
    data: JByteArray,
) -> jlong {
    let bytes = match env.convert_byte_array(&data) {
        Ok(b) => b,
        Err(_) => return 0,
    };
    let result = catch_unwind(AssertUnwindSafe(|| {
        let mut engine = Engine::default();
        match engine.deserialize(&bytes) {
            Ok(()) => Box::into_raw(Box::new(engine)) as jlong,
            Err(_) => 0,
        }
    }));
    result.unwrap_or(0)
}

#[no_mangle]
pub extern "system" fn Java_dev_nerdx_kapsula_adblock_NativeEngine_nativeSerialize(
    env: JNIEnv,
    _class: JClass,
    handle: jlong,
) -> jbyteArray {
    let Some(engine) = engine(handle) else { return std::ptr::null_mut() };
    let data = match catch_unwind(AssertUnwindSafe(|| engine.serialize())) {
        Ok(d) => d,
        Err(_) => return std::ptr::null_mut(),
    };
    match env.byte_array_from_slice(&data) {
        Ok(arr) => arr.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

#[no_mangle]
pub extern "system" fn Java_dev_nerdx_kapsula_adblock_NativeEngine_nativeDestroy(
    _env: JNIEnv,
    _class: JClass,
    handle: jlong,
) {
    if handle != 0 {
        // SAFETY: el puntero proviene de Box::into_raw y Kotlin lo libera una sola vez.
        let _ = catch_unwind(|| unsafe { drop(Box::from_raw(handle as *mut Engine)) });
    }
}

/// 0 = permitir, 1 = bloquear.
#[no_mangle]
pub extern "system" fn Java_dev_nerdx_kapsula_adblock_NativeEngine_nativeCheck(
    mut env: JNIEnv,
    _class: JClass,
    handle: jlong,
    url: JString,
    source_url: JString,
    request_type: JString,
) -> jint {
    let Some(engine) = engine(handle) else { return 0 };
    let (Some(url), Some(source), Some(kind)) = (
        read_string(&mut env, &url),
        read_string(&mut env, &source_url),
        read_string(&mut env, &request_type),
    ) else {
        return 0;
    };
    let result = catch_unwind(AssertUnwindSafe(|| match Request::new(&url, &source, &kind, "get") {
        Ok(req) => {
            if engine.check_network_request(&req).should_block() {
                1
            } else {
                0
            }
        }
        Err(_) => 0,
    }));
    result.unwrap_or(0)
}

/// Recursos cosméticos de una URL: [generichide ("1"/"0"), selectores separados por '\n',
/// excepciones separadas por '\n'].
#[no_mangle]
pub extern "system" fn Java_dev_nerdx_kapsula_adblock_NativeEngine_nativeCosmetic(
    mut env: JNIEnv,
    _class: JClass,
    handle: jlong,
    url: JString,
) -> jobjectArray {
    let Some(engine) = engine(handle) else { return std::ptr::null_mut() };
    let Some(url) = read_string(&mut env, &url) else { return std::ptr::null_mut() };
    let res = match catch_unwind(AssertUnwindSafe(|| engine.url_cosmetic_resources(&url))) {
        Ok(r) => r,
        Err(_) => return std::ptr::null_mut(),
    };
    let selectors: Vec<String> = res.hide_selectors.into_iter().collect();
    let exceptions: Vec<String> = res.exceptions.into_iter().collect();
    let items = vec![
        if res.generichide { "1".to_string() } else { "0".to_string() },
        selectors.join("\n"),
        exceptions.join("\n"),
    ];
    new_string_array(&mut env, &items)
}

/// Selectores genéricos que aplican a las clases e ids vistos en la página, separados por '\n'.
#[no_mangle]
pub extern "system" fn Java_dev_nerdx_kapsula_adblock_NativeEngine_nativeHiddenSelectors(
    mut env: JNIEnv,
    _class: JClass,
    handle: jlong,
    classes: JObjectArray,
    ids: JObjectArray,
    exceptions: JObjectArray,
) -> jstring {
    let Some(engine) = engine(handle) else { return std::ptr::null_mut() };
    let classes = read_string_array(&mut env, &classes);
    let ids = read_string_array(&mut env, &ids);
    let exceptions: HashSet<String> = read_string_array(&mut env, &exceptions).into_iter().collect();
    let joined = match catch_unwind(AssertUnwindSafe(|| {
        engine.hidden_class_id_selectors(classes.iter(), ids.iter(), &exceptions).join("\n")
    })) {
        Ok(s) => s,
        Err(_) => return std::ptr::null_mut(),
    };
    match env.new_string(joined) {
        Ok(s) => s.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build(lists: &[&str]) -> Engine {
        let mut set = FilterSet::new(false);
        for l in lists {
            set.add_filter_list(l.to_string(), ParseOptions::default());
        }
        Engine::new_with_filter_set(set)
    }

    #[test]
    fn blocks_and_roundtrips() {
        let engine = build(&["||doubleclick.net^\n@@||good.doubleclick.net^\nexample.com##.ad-banner\n##.generic-ad"]);
        let req = Request::new("https://ad.doubleclick.net/x.js", "https://news.com", "script", "get").unwrap();
        assert!(engine.check_network_request(&req).should_block());
        let ok = Request::new("https://good.doubleclick.net/x.js", "https://news.com", "script", "get").unwrap();
        assert!(!engine.check_network_request(&ok).should_block());
        let res = engine.url_cosmetic_resources("https://example.com/");
        assert!(res.hide_selectors.contains(".ad-banner"));
        let generic = engine.hidden_class_id_selectors(["generic-ad"].iter(), Vec::<String>::new().iter(), &res.exceptions);
        assert_eq!(generic, vec![".generic-ad".to_string()]);

        let data = engine.serialize();
        let mut copy = Engine::default();
        copy.deserialize(&data).unwrap();
        assert!(copy.check_network_request(&req).should_block());
    }

    #[test]
    fn real_lists() {
        let Ok(dir) = std::env::var("KAPSULA_LISTS") else { return };
        let names = ["easylist.txt", "easyprivacy.txt", "ublock-filters.txt", "ublock-privacy.txt", "adguard-base.txt", "peter-lowe.txt"];
        let texts: Vec<String> = names.iter().map(|n| std::fs::read_to_string(format!("{dir}/{n}")).unwrap()).collect();
        let t = std::time::Instant::now();
        let refs: Vec<&str> = texts.iter().map(|s| s.as_str()).collect();
        let engine = build(&refs);
        let built = t.elapsed();
        let data = engine.serialize();
        let t2 = std::time::Instant::now();
        let mut copy = Engine::default();
        copy.deserialize(&data).unwrap();
        eprintln!("build {:?}, serialized {} bytes, deserialize {:?}", built, data.len(), t2.elapsed());
        let req = Request::new("https://securepubads.g.doubleclick.net/tag/js/gpt.js", "https://news.com", "script", "get").unwrap();
        assert!(copy.check_network_request(&req).should_block());
        let fine = Request::new("https://news.com/app.js", "https://news.com", "script", "get").unwrap();
        assert!(!copy.check_network_request(&fine).should_block());
    }
}
