//! Win32 side of the AppContainer launcher: profile and capability SIDs,
//! ACEs on the policy paths, the Job Object, and `CreateProcessW` with
//! `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES`.
#![allow(unsafe_code)]

use std::{
    ffi::OsStr,
    fs::File,
    os::windows::{
        ffi::OsStrExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::Path,
    ptr,
};

use windows_sys::{
    Win32::{
        Foundation::{
            ERROR_SUCCESS, HANDLE, HANDLE_FLAG_INHERIT, HLOCAL, INVALID_HANDLE_VALUE, LocalFree,
            SetHandleInformation, WAIT_OBJECT_0, WIN32_ERROR,
        },
        Security::{
            ACCESS_ALLOWED_ACE, ACE_HEADER, ACL, ACL_SIZE_INFORMATION, AclSizeInformation,
            Authorization::{
                ConvertStringSidToSidW, DENY_ACCESS, EXPLICIT_ACCESS_W, GRANT_ACCESS,
                GetNamedSecurityInfoW, NO_MULTIPLE_TRUSTEE, SE_FILE_OBJECT, SetEntriesInAclW,
                SetNamedSecurityInfoW, TRUSTEE_IS_SID, TRUSTEE_IS_UNKNOWN, TRUSTEE_W,
            },
            CONTAINER_INHERIT_ACE, DACL_SECURITY_INFORMATION, DeriveCapabilitySidsFromName,
            EqualSid, FreeSid, GetAce, GetAclInformation, INHERITED_ACE,
            Isolation::{CreateAppContainerProfile, DeriveAppContainerSidFromAppContainerName},
            OBJECT_INHERIT_ACE, PSECURITY_DESCRIPTOR, PSID, SECURITY_CAPABILITIES,
            SID_AND_ATTRIBUTES,
        },
        Storage::FileSystem::{
            DELETE, FILE_ALL_ACCESS, FILE_APPEND_DATA, FILE_DELETE_CHILD, FILE_GENERIC_EXECUTE,
            FILE_GENERIC_READ, FILE_GENERIC_WRITE, FILE_WRITE_ATTRIBUTES, FILE_WRITE_DATA,
            FILE_WRITE_EA,
        },
        System::{
            Console::{GetStdHandle, STD_ERROR_HANDLE, STD_OUTPUT_HANDLE},
            JobObjects::{
                AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_CPU_RATE_CONTROL_ENABLE,
                JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP, JOB_OBJECT_LIMIT_ACTIVE_PROCESS,
                JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION, JOB_OBJECT_LIMIT_JOB_MEMORY,
                JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_CPU_RATE_CONTROL_INFORMATION,
                JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectCpuRateControlInformation,
                JobObjectExtendedLimitInformation, SetInformationJobObject,
            },
            SystemServices::SE_GROUP_ENABLED,
            Threading::{
                CREATE_NO_WINDOW, CREATE_SUSPENDED, CREATE_UNICODE_ENVIRONMENT, CreateProcessW,
                DeleteProcThreadAttributeList, EXTENDED_STARTUPINFO_PRESENT, GetExitCodeProcess,
                INFINITE, InitializeProcThreadAttributeList, LPPROC_THREAD_ATTRIBUTE_LIST,
                PROC_THREAD_ATTRIBUTE_HANDLE_LIST, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
                PROCESS_INFORMATION, ResumeThread, STARTF_USESTDHANDLES, STARTUPINFOEXW,
                TerminateProcess, UpdateProcThreadAttribute, WaitForSingleObject,
            },
        },
    },
    core::HRESULT,
};

use super::appcontainer::{DenyAccess, GrantAccess, JobLimits, LaunchSpec};

type Result<T> = std::result::Result<T, String>;

/// `HRESULT_FROM_WIN32(ERROR_ALREADY_EXISTS)`.
const PROFILE_EXISTS: HRESULT = 0x8007_00B7_u32 as HRESULT;

/// Network capabilities: `internetClient`, `internetClientServer`,
/// `privateNetworkClientServer`.
const NETWORK_CAPABILITIES: [&str; 3] = ["S-1-15-3-1", "S-1-15-3-2", "S-1-15-3-3"];

const READ_MASK: u32 = FILE_GENERIC_READ | FILE_GENERIC_EXECUTE;
const WRITE_MASK: u32 = READ_MASK | FILE_GENERIC_WRITE | DELETE | FILE_DELETE_CHILD;
/// Without `SYNCHRONIZE`, which `FILE_GENERIC_WRITE` carries and reads need.
const DENY_WRITE_MASK: u32 = FILE_WRITE_DATA
    | FILE_APPEND_DATA
    | FILE_WRITE_EA
    | FILE_WRITE_ATTRIBUTES
    | DELETE
    | FILE_DELETE_CHILD;

fn wide(text: &OsStr) -> Vec<u16> {
    text.encode_wide().chain(Some(0)).collect()
}

fn last_error(what: &str) -> String {
    format!("{what} failed: {}", std::io::Error::last_os_error())
}

fn win32_error(what: &str, code: WIN32_ERROR) -> String {
    format!(
        "{what} failed: {}",
        std::io::Error::from_raw_os_error(code as i32)
    )
}

/// Memory returned by an API that documents `LocalFree`.
struct Local<T>(*mut T);

impl<T> Drop for Local<T> {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: allocated by the API that produced it, freed once.
            unsafe { LocalFree(self.0.cast() as HLOCAL) };
        }
    }
}

/// AppContainer SID, freed with `FreeSid`.
struct ContainerSid(PSID);

impl Drop for ContainerSid {
    fn drop(&mut self) {
        // SAFETY: returned by Create/DeriveAppContainer*, freed once.
        unsafe { FreeSid(self.0) };
    }
}

fn container_sid(profile: &str) -> Result<ContainerSid> {
    let name = wide(OsStr::new(profile));
    let description = wide(OsStr::new("Antre agent sandbox"));
    let mut sid: PSID = ptr::null_mut();
    // SAFETY: valid NUL-terminated strings, out pointer to a local.
    let created = unsafe {
        CreateAppContainerProfile(
            name.as_ptr(),
            name.as_ptr(),
            description.as_ptr(),
            ptr::null(),
            0,
            &mut sid,
        )
    };
    if created >= 0 {
        return Ok(ContainerSid(sid));
    }
    if created != PROFILE_EXISTS {
        return Err(format!(
            "CreateAppContainerProfile failed: HRESULT {created:#010x}"
        ));
    }
    // SAFETY: as above.
    let derived = unsafe { DeriveAppContainerSidFromAppContainerName(name.as_ptr(), &mut sid) };
    if derived < 0 {
        return Err(format!(
            "DeriveAppContainerSidFromAppContainerName failed: HRESULT {derived:#010x}"
        ));
    }
    Ok(ContainerSid(sid))
}

fn capability_sid(name: &str) -> Result<Local<core::ffi::c_void>> {
    let wide_name = wide(OsStr::new(name));
    let mut groups: *mut PSID = ptr::null_mut();
    let mut group_count = 0u32;
    let mut capabilities: *mut PSID = ptr::null_mut();
    let mut capability_count = 0u32;
    // SAFETY: valid string, out pointers to locals.
    let ok = unsafe {
        DeriveCapabilitySidsFromName(
            wide_name.as_ptr(),
            &mut groups,
            &mut group_count,
            &mut capabilities,
            &mut capability_count,
        )
    };
    if ok == 0 {
        return Err(last_error("DeriveCapabilitySidsFromName"));
    }
    // SAFETY: both arrays hold `count` LocalAlloc'd SIDs and are themselves
    // LocalAlloc'd; each is freed once, except the capability SID kept.
    unsafe {
        let groups = Local(groups);
        for index in 0..group_count as usize {
            drop(Local(*groups.0.add(index)));
        }
        let capabilities = Local(capabilities);
        let mut kept = None;
        for index in 0..capability_count as usize {
            let sid = Local(*capabilities.0.add(index));
            if kept.is_none() {
                kept = Some(sid);
            }
        }
        kept.ok_or_else(|| format!("no capability SID derived for {name}"))
    }
}

fn well_known_sid(text: &str) -> Result<Local<core::ffi::c_void>> {
    let wide_text = wide(OsStr::new(text));
    let mut sid: PSID = ptr::null_mut();
    // SAFETY: valid string, out pointer to a local.
    if unsafe { ConvertStringSidToSidW(wide_text.as_ptr(), &mut sid) } == 0 {
        return Err(last_error(&format!("ConvertStringSidToSidW({text})")));
    }
    Ok(Local(sid))
}

struct AceWant {
    sid: PSID,
    mask: u32,
    deny: bool,
}

/// Whether `acl` already holds an explicit ACE covering `want`.
///
/// # Safety
/// `acl` must be a valid ACL and `want.sid` a valid SID.
unsafe fn has_ace(acl: *const ACL, want: &AceWant, inherit: u8) -> bool {
    let mut info = ACL_SIZE_INFORMATION::default();
    // SAFETY: caller guarantees `acl`; `info` is the documented out struct.
    let ok = unsafe {
        GetAclInformation(
            acl,
            (&mut info as *mut ACL_SIZE_INFORMATION).cast(),
            size_of::<ACL_SIZE_INFORMATION>() as u32,
            AclSizeInformation,
        )
    };
    if ok == 0 {
        return false;
    }
    let wanted_type = if want.deny {
        1
    } else {
        0
    };
    (0..info.AceCount).any(|index| {
        let mut ace: *mut core::ffi::c_void = ptr::null_mut();
        // SAFETY: index < AceCount of a valid ACL.
        if unsafe { GetAce(acl, index, &mut ace) } == 0 {
            return false;
        }
        // SAFETY: every ACE starts with an ACE_HEADER; allow and deny ACEs
        // share the ACCESS_ALLOWED_ACE layout.
        let header = unsafe { &*(ace as *const ACE_HEADER) };
        if header.AceType != wanted_type
            || header.AceFlags & INHERITED_ACE as u8 != 0
            || header.AceFlags & (OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE) as u8 != inherit
        {
            return false;
        }
        let body = ace as *const ACCESS_ALLOWED_ACE;
        // SAFETY: as above; SidStart is where the ACE's SID begins.
        unsafe {
            (*body).Mask & want.mask == want.mask
                && EqualSid(ptr::addr_of!((*body).SidStart) as PSID, want.sid) != 0
        }
    })
}

/// Add the missing ACEs of `wants` to `path`'s DACL. Already present ACEs
/// are left alone, so repeated launches do not rewrite (and re-propagate)
/// the ACL of a large tree.
fn ensure_aces(path: &Path, wants: &[AceWant]) -> Result<()> {
    let wide_path = wide(path.as_os_str());
    let inherit = if path.is_dir() {
        (OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE) as u8
    } else {
        0
    };
    let mut dacl: *mut ACL = ptr::null_mut();
    let mut descriptor: PSECURITY_DESCRIPTOR = ptr::null_mut();
    // SAFETY: valid path string and out pointers to locals.
    let read = unsafe {
        GetNamedSecurityInfoW(
            wide_path.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            ptr::null_mut(),
            ptr::null_mut(),
            &mut dacl,
            ptr::null_mut(),
            &mut descriptor,
        )
    };
    if read != ERROR_SUCCESS {
        return Err(win32_error(
            &format!("reading the ACL of {}", path.display()),
            read,
        ));
    }
    let _descriptor = Local(descriptor);
    if dacl.is_null() {
        // A NULL DACL grants everyone everything; rebuilding it from our
        // entries alone would lock the owner out.
        return Err(format!(
            "{} has no DACL (open to everyone); refusing to sandbox it",
            path.display()
        ));
    }
    let entries: Vec<EXPLICIT_ACCESS_W> = wants
        .iter()
        // SAFETY: `dacl` is the valid DACL read above, SIDs are owned by the caller.
        .filter(|want| !unsafe { has_ace(dacl, want, inherit) })
        .map(|want| EXPLICIT_ACCESS_W {
            grfAccessPermissions: want.mask,
            grfAccessMode: if want.deny { DENY_ACCESS } else { GRANT_ACCESS },
            grfInheritance: u32::from(inherit),
            Trustee: TRUSTEE_W {
                pMultipleTrustee: ptr::null_mut(),
                MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
                TrusteeForm: TRUSTEE_IS_SID,
                TrusteeType: TRUSTEE_IS_UNKNOWN,
                ptstrName: want.sid.cast(),
            },
        })
        .collect();
    if entries.is_empty() {
        return Ok(());
    }
    let mut new_acl: *mut ACL = ptr::null_mut();
    // SAFETY: entries and old ACL are valid for the call.
    let merged =
        unsafe { SetEntriesInAclW(entries.len() as u32, entries.as_ptr(), dacl, &mut new_acl) };
    if merged != ERROR_SUCCESS {
        return Err(win32_error("SetEntriesInAclW", merged));
    }
    let new_acl = Local(new_acl);
    // SAFETY: valid path and ACL.
    let written = unsafe {
        SetNamedSecurityInfoW(
            wide_path.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            ptr::null_mut(),
            ptr::null_mut(),
            new_acl.0,
            ptr::null(),
        )
    };
    if written != ERROR_SUCCESS {
        return Err(win32_error(
            &format!(
                "granting the sandbox access to {} (do you own it?)",
                path.display()
            ),
            written,
        ));
    }
    Ok(())
}

fn job_object(limits: &JobLimits) -> Result<OwnedHandle> {
    // SAFETY: anonymous job with default security.
    let raw = unsafe { CreateJobObjectW(ptr::null(), ptr::null()) };
    if raw.is_null() {
        return Err(last_error("CreateJobObjectW"));
    }
    // SAFETY: fresh handle we own.
    let job = unsafe { OwnedHandle::from_raw_handle(raw) };
    let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    let mut flags =
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
    if let Some(bytes) = limits.memory_bytes {
        flags |= JOB_OBJECT_LIMIT_JOB_MEMORY;
        info.JobMemoryLimit = usize::try_from(bytes).unwrap_or(usize::MAX);
    }
    if let Some(max) = limits.max_processes {
        flags |= JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
        info.BasicLimitInformation.ActiveProcessLimit = max;
    }
    info.BasicLimitInformation.LimitFlags = flags;
    // SAFETY: documented struct for this information class.
    let ok = unsafe {
        SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
    };
    if ok == 0 {
        return Err(last_error("SetInformationJobObject(limits)"));
    }
    if let Some(rate) = limits.cpu_rate {
        let mut cpu = JOBOBJECT_CPU_RATE_CONTROL_INFORMATION {
            ControlFlags: JOB_OBJECT_CPU_RATE_CONTROL_ENABLE | JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP,
            ..Default::default()
        };
        cpu.Anonymous.CpuRate = rate;
        // SAFETY: documented struct for this information class.
        let ok = unsafe {
            SetInformationJobObject(
                job.as_raw_handle(),
                JobObjectCpuRateControlInformation,
                (&cpu as *const JOBOBJECT_CPU_RATE_CONTROL_INFORMATION).cast(),
                size_of::<JOBOBJECT_CPU_RATE_CONTROL_INFORMATION>() as u32,
            )
        };
        if ok == 0 {
            return Err(last_error("SetInformationJobObject(cpu rate)"));
        }
    }
    Ok(job)
}

/// `PROC_THREAD_ATTRIBUTE_LIST` storage, deleted on drop.
struct AttributeList {
    // usize elements keep the opaque list pointer-aligned.
    buffer: Vec<usize>,
}

impl AttributeList {
    fn new(count: u32) -> Result<Self> {
        let mut size = 0usize;
        // SAFETY: size query with a null list, as documented.
        unsafe { InitializeProcThreadAttributeList(ptr::null_mut(), count, 0, &mut size) };
        let mut buffer = vec![0usize; size.div_ceil(size_of::<usize>())];
        // SAFETY: buffer has at least `size` bytes.
        let ok = unsafe {
            InitializeProcThreadAttributeList(buffer.as_mut_ptr().cast(), count, 0, &mut size)
        };
        if ok == 0 {
            return Err(last_error("InitializeProcThreadAttributeList"));
        }
        Ok(Self { buffer })
    }

    fn as_ptr(&mut self) -> LPPROC_THREAD_ATTRIBUTE_LIST {
        self.buffer.as_mut_ptr().cast()
    }

    /// # Safety
    /// `value` must stay valid until the process is created.
    unsafe fn set<T>(&mut self, attribute: u32, value: *const T, size: usize) -> Result<()> {
        // SAFETY: initialized list; caller keeps `value` alive.
        let ok = unsafe {
            UpdateProcThreadAttribute(
                self.as_ptr(),
                0,
                attribute as usize,
                value.cast(),
                size,
                ptr::null_mut(),
                ptr::null(),
            )
        };
        if ok == 0 {
            return Err(last_error("UpdateProcThreadAttribute"));
        }
        Ok(())
    }
}

impl Drop for AttributeList {
    fn drop(&mut self) {
        // SAFETY: initialized in `new`.
        unsafe { DeleteProcThreadAttributeList(self.as_ptr()) };
    }
}

fn make_inheritable(handle: HANDLE) -> Result<()> {
    // SAFETY: a handle this process holds.
    if unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT) } == 0 {
        return Err(last_error("SetHandleInformation"));
    }
    Ok(())
}

fn environment_block(env: &[(String, String)]) -> Vec<u16> {
    let mut block: Vec<u16> = env
        .iter()
        .flat_map(|(key, value)| {
            format!("{key}={value}")
                .encode_utf16()
                .chain(Some(0))
                .collect::<Vec<_>>()
        })
        .collect();
    if block.is_empty() {
        block.push(0);
    }
    block.push(0);
    block
}

/// Apply the ACEs, start the command in the AppContainer inside a fresh
/// job, wait for it and return its exit code.
pub fn launch(spec: &LaunchSpec) -> Result<i32> {
    let container = container_sid(&spec.profile)?;

    let mut capability_sids = Vec::new();
    for grant in &spec.grants {
        if std::fs::symlink_metadata(&grant.path).is_err() {
            continue;
        }
        let sid = capability_sid(&grant.capability)?;
        let mask = match grant.access {
            GrantAccess::Read => READ_MASK,
            GrantAccess::Write => WRITE_MASK,
        };
        ensure_aces(&grant.path, &[AceWant {
            sid: sid.0,
            mask,
            deny: false,
        }])?;
        capability_sids.push(sid);
    }
    for deny in &spec.denies {
        if std::fs::symlink_metadata(&deny.path).is_err() {
            continue;
        }
        let mask = match deny.access {
            DenyAccess::All => FILE_ALL_ACCESS,
            DenyAccess::Write => DENY_WRITE_MASK,
        };
        ensure_aces(&deny.path, &[AceWant {
            sid: container.0,
            mask,
            deny: true,
        }])?;
    }
    if spec.network {
        for text in NETWORK_CAPABILITIES {
            capability_sids.push(well_known_sid(text)?);
        }
    }

    let mut capabilities: Vec<SID_AND_ATTRIBUTES> = capability_sids
        .iter()
        .map(|sid| SID_AND_ATTRIBUTES {
            Sid: sid.0,
            Attributes: SE_GROUP_ENABLED as u32,
        })
        .collect();
    let security = SECURITY_CAPABILITIES {
        AppContainerSid: container.0,
        Capabilities: if capabilities.is_empty() {
            ptr::null_mut()
        } else {
            capabilities.as_mut_ptr()
        },
        CapabilityCount: capabilities.len() as u32,
        Reserved: 0,
    };

    let stdin: OwnedHandle = File::open("NUL")
        .map_err(|error| format!("opening NUL: {error}"))?
        .into();
    // SAFETY: standard handles of this process.
    let stdout = unsafe { GetStdHandle(STD_OUTPUT_HANDLE) };
    // SAFETY: as above.
    let stderr = unsafe { GetStdHandle(STD_ERROR_HANDLE) };
    let mut inherited: Vec<HANDLE> = vec![stdin.as_raw_handle()];
    for handle in [stdout, stderr] {
        if !handle.is_null() && handle != INVALID_HANDLE_VALUE && !inherited.contains(&handle) {
            inherited.push(handle);
        }
    }
    for handle in &inherited {
        make_inheritable(*handle)?;
    }

    let mut attributes = AttributeList::new(2)?;
    // SAFETY: `security`, `capabilities` and `inherited` outlive CreateProcessW.
    unsafe {
        attributes.set(
            PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
            &security,
            size_of::<SECURITY_CAPABILITIES>(),
        )?;
        attributes.set(
            PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
            inherited.as_ptr(),
            inherited.len() * size_of::<HANDLE>(),
        )?;
    }

    let mut startup = STARTUPINFOEXW::default();
    startup.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = stdin.as_raw_handle();
    startup.StartupInfo.hStdOutput = stdout;
    startup.StartupInfo.hStdError = stderr;
    startup.lpAttributeList = attributes.as_ptr();

    let program = wide(spec.program.as_os_str());
    let mut command_line = wide(OsStr::new(&spec.command_line));
    let cwd = wide(spec.cwd.as_os_str());
    let env = environment_block(&spec.env);
    let job = job_object(&spec.limits)?;

    let mut info = PROCESS_INFORMATION::default();
    // SAFETY: every pointer refers to a live local; the command line buffer
    // is mutable as CreateProcessW requires.
    let created = unsafe {
        CreateProcessW(
            program.as_ptr(),
            command_line.as_mut_ptr(),
            ptr::null(),
            ptr::null(),
            1,
            EXTENDED_STARTUPINFO_PRESENT
                | CREATE_UNICODE_ENVIRONMENT
                | CREATE_SUSPENDED
                | CREATE_NO_WINDOW,
            env.as_ptr().cast(),
            cwd.as_ptr(),
            &startup.StartupInfo,
            &mut info,
        )
    };
    if created == 0 {
        return Err(last_error(&format!(
            "starting {} in the AppContainer",
            spec.program.display()
        )));
    }
    // SAFETY: handles returned by CreateProcessW, owned from here on.
    let process = unsafe { OwnedHandle::from_raw_handle(info.hProcess) };
    // SAFETY: as above.
    let thread = unsafe { OwnedHandle::from_raw_handle(info.hThread) };

    // SAFETY: live job and process handles.
    if unsafe { AssignProcessToJobObject(job.as_raw_handle(), process.as_raw_handle()) } == 0 {
        let error = last_error("AssignProcessToJobObject");
        // SAFETY: suspended child we own.
        unsafe { TerminateProcess(process.as_raw_handle(), 1) };
        return Err(error);
    }
    // SAFETY: suspended main thread we own.
    if unsafe { ResumeThread(thread.as_raw_handle()) } == u32::MAX {
        let error = last_error("ResumeThread");
        // SAFETY: as above.
        unsafe { TerminateProcess(process.as_raw_handle(), 1) };
        return Err(error);
    }
    drop(thread);

    // SAFETY: live process handle.
    if unsafe { WaitForSingleObject(process.as_raw_handle(), INFINITE) } != WAIT_OBJECT_0 {
        return Err(last_error("WaitForSingleObject"));
    }
    let mut code = 0u32;
    // SAFETY: live process handle, out pointer to a local.
    if unsafe { GetExitCodeProcess(process.as_raw_handle(), &mut code) } == 0 {
        return Err(last_error("GetExitCodeProcess"));
    }
    // The job (and any process the command left behind) dies with `job`.
    drop(job);
    // NTSTATUS-style codes keep their bit pattern.
    Ok(code as i32)
}

/// Start `cmd.exe /c exit 0` in the profile: proves AppContainer process
/// creation works on this host.
pub fn probe(profile: &str) -> bool {
    let Some(system_root) = std::env::var_os("SystemRoot") else {
        return false;
    };
    let program = Path::new(&system_root).join("System32").join("cmd.exe");
    let spec = LaunchSpec {
        profile: profile.to_string(),
        grants: Vec::new(),
        denies: Vec::new(),
        network: false,
        command_line: super::appcontainer::command_line(&program, ["/d", "/c", "exit 0"]),
        program,
        cwd: Path::new(&system_root).to_path_buf(),
        env: vec![(
            "SystemRoot".into(),
            system_root.to_string_lossy().into_owned(),
        )],
        limits: JobLimits::default(),
    };
    // The probe's child shares this process's standard handles.
    matches!(launch(&spec), Ok(0))
}
