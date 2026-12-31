using System.IO;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    internal bool UpdateBusy=>Volatile.Read(ref _importStop)!=null||Volatile.Read(ref _rescanRunning)!=0||
        _sync!=null||_syncGate.CurrentCount==0;

    internal static void CheckpointForUpdate()
    {
        if(!File.Exists(DatabaseFactory.DatabasePath))throw new IOException("UPDATE_DATA");
        using var db=DatabaseFactory.Open();
        using var sql=db.CreateCommand();
        sql.CommandTimeout=5;
        sql.CommandText="PRAGMA wal_checkpoint(TRUNCATE)";
        using var row=sql.ExecuteReader();
        if(!row.Read()||row.GetInt32(0)!=0||row.GetInt32(1)!=row.GetInt32(2))
            throw new IOException("UPDATE_BUSY");
    }

    internal async Task<bool> FlushBeforeUpdate()
    {
        if(UpdateBusy)return false;
        if(AppearanceFlush is {} pending)await pending;
        if(!await _uiSettingsWriteLock.WaitAsync(TimeSpan.FromSeconds(5)))return false;
        try{
            lock(_uiSettingsGate)if(_pendingUiPatches.Count!=0)return false;
            await Task.Run(CheckpointForUpdate);
            return !UpdateBusy;
        }
        finally{_uiSettingsWriteLock.Release();}
    }
}

public partial class MainWindow
{
    private bool updateExit;
    private int pendingOperations;
    private ReleaseUpdater? updater;
    private ReleaseUpdater Updates=>updater??=ReleaseUpdater.Create();
#if !IR_DISTRIBUTION
    internal void InstallTestFeed(ReleaseUpdater value)
    {
        if(!App.TestRunUsesIsolatedData||updater!=null)throw new InvalidOperationException();
        updater=value;
    }
#endif
    private bool UnsafeToRestart=>_closed||DeferredClosePending||_artSession||_embeddedDirty||
        _imageEditorOpen||_widgets?.HasDraft==true||_prismWindow?.HasUnsavedChanges==true||
        _cutWindow?.HasUnsavedChanges==true||LiveViewers.Any(v=>v.HasDraft)||
        _bridge==null||_bridge.UpdateBusy||pendingOperations!=0;

    private async Task<UpdateProgress> ApplyUpdate(string version)
    {
        if(UnsafeToRestart||updateExit)return new("blocked",Reason:"busy");
        return await Updates.Install(version,async _=>{
            if(UnsafeToRestart||_bridge==null)return false;
            if(!await _bridge.FlushBeforeUpdate()||UnsafeToRestart)return false;
            updateExit=true;
            try{Close();return _closed;}
            finally{if(!_closed)updateExit=false;}
        });
    }
}
